// Arguments are passed directly by the sharing server. No path is interpreted by a shell.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#ifdef __APPLE__
#include <copyfile.h>
#include <sandbox.h>
#include <sys/param.h>
#else
#include <sys/xattr.h>
#include <linux/openat2.h>
#include <linux/landlock.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#endif

static int valid_part(const char *part) {
    return *part && !strchr(part, '/') && !strchr(part, '\\') &&
           strcmp(part, ".") && strcmp(part, "..");
}

static int confine(int root, const char *path) {
#ifdef __APPLE__
    // The kernel also checks scope at the instant of a mutation when a local
    // process moves an already-open directory. Escape path literals in SBPL.
    size_t length = strlen(path);
    char *escaped = calloc(length * 2 + 1, 1);
    char *profile = malloc(length * 2 + 180);
    if (!escaped || !profile) return -1;
    char *out = escaped;
    for (const unsigned char *p = (const unsigned char *)path; *p; p++) {
        if (*p < 32 || *p == 127) return -1;
        if (*p == '\\' || *p == '"') *out++ = '\\';
        *out++ = *p;
    }
    snprintf(profile, length * 2 + 180,
             "(version 1)(allow default)(deny file-write*)(allow file-write* (subpath \"%s\"))", escaped);
    return sandbox_init(profile, 0, NULL);
#else
    (void)path;
    __u64 rights = LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_MAKE_REG |
                   LANDLOCK_ACCESS_FS_MAKE_DIR | LANDLOCK_ACCESS_FS_MAKE_SYM | LANDLOCK_ACCESS_FS_REFER;
    struct landlock_ruleset_attr rules = { .handled_access_fs = rights };
    int set = syscall(SYS_landlock_create_ruleset, &rules, sizeof(rules), 0);
    struct landlock_path_beneath_attr subtree = { .allowed_access = rights, .parent_fd = root };
    if (set < 0 || syscall(SYS_landlock_add_rule, set, LANDLOCK_RULE_PATH_BENEATH, &subtree, 0) ||
        prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || syscall(SYS_landlock_restrict_self, set, 0))
        return -1;
    close(set);
    return 0;
#endif
}

static int open_folder(int parent, const char *name) {
#ifdef __APPLE__
    return openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
#else
    struct open_how how = { .flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC,
                            .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV };
    return syscall(SYS_openat2, parent, name, &how, sizeof(how));
#endif
}

static int64_t change_ns(const struct stat *st) {
#ifdef __APPLE__
    struct timespec t = st->st_ctimespec;
#else
    struct timespec t = st->st_ctim;
#endif
    return (int64_t)t.tv_sec * INT64_C(1000000000) + t.tv_nsec;
}

// The stage is a new inode. Carry the owner's access controls across publication.
static int copy_permissions(int source, int stage, const struct stat *old) {
    struct stat fresh;
    if ((old->st_mode & (S_ISUID | S_ISGID)) || fstat(stage, &fresh)) return -1;
    if ((old->st_uid != fresh.st_uid || old->st_gid != fresh.st_gid) &&
        fchown(stage, old->st_uid, old->st_gid)) return -1;
#ifdef __APPLE__
    if (fcopyfile(source, stage, NULL, COPYFILE_ACL | COPYFILE_XATTR)) return -1;
#else
    const char *key = "system.posix_acl_access";
    ssize_t size = fgetxattr(source, key, NULL, 0);
    if (size < 0) {
        if (errno != ENODATA && errno != ENOTSUP) return -1;
        if (fremovexattr(stage, key) && errno != ENODATA && errno != ENOTSUP) return -1;
    } else {
        void *acl = malloc(size);
        if (!acl || fgetxattr(source, key, acl, size) != size || fsetxattr(stage, key, acl, size, 0)) return -1;
        free(acl);
    }
#endif
    return fchmod(stage, old->st_mode & 0777);
}

int main(int argc, char **argv) {
    // root, root device, root inode, relative source, leaf inode, change ns, new basename
    if ((argc != 7 && argc != 8 && argc != 10 && argc != 12) || (argc == 8 && !valid_part(argv[7]))) return 2;
    int root = open(argv[1], O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    struct stat base, item;
    if (root < 0 || fstat(root, &base) || (uintmax_t)base.st_dev != strtoumax(argv[2], NULL, 10) ||
        (uintmax_t)base.st_ino != strtoumax(argv[3], NULL, 10)) return 2;
    if (confine(root, argv[1])) return 3;
    int parent = root;
    char *leaf = argv[4], *slash;
    while ((slash = strchr(leaf, '/'))) {
        *slash = 0;
        if (!valid_part(leaf)) return 2;
        int next = open_folder(parent, leaf);
        if (next < 0 || fstat(next, &item) || item.st_dev != base.st_dev) return 2;
        if (parent != root) close(parent);
        parent = next;
        leaf = slash + 1;
    }
    if (argc == 7 && !strcmp(argv[6], "stage")) {
        if (parent != root || !valid_part(leaf) || strncmp(leaf, ".givetron-upload-", 17)) return 2;
        int fd = openat(root, leaf, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
        if (fd < 0 || fstat(fd, &item)) return errno == ENOSPC ? 5 : 2;
        printf("%" PRIuMAX "\n", (uintmax_t)item.st_ino);
        fflush(stdout);
        char confirmed;
        if (read(STDIN_FILENO, &confirmed, 1) != 1 || confirmed != 'W') {
            struct stat now;
            if (!fstatat(root, leaf, &now, AT_SYMLINK_NOFOLLOW) && now.st_dev == item.st_dev && now.st_ino == item.st_ino)
                unlinkat(root, leaf, 0);
            return 2;
        }
        char buffer[65536];
        ssize_t count;
        while ((count = read(STDIN_FILENO, buffer, sizeof(buffer))) > 0) {
            ssize_t sent = 0;
            while (sent < count) {
                ssize_t n = write(fd, buffer + sent, count - sent);
                if (n <= 0) return errno == ENOSPC ? 5 : 2;
                sent += n;
            }
        }
        if (count < 0 || fsync(fd) || close(fd)) return errno == ENOSPC ? 5 : 2;
        return 0;
    }
    if (argc == 12) {
        const char *stage = argv[7];
        if (strcmp(argv[6], "replace") || !valid_part(leaf) || !valid_part(stage) ||
            strncmp(stage, ".givetron-upload-", 17) || fstat(parent, &item) ||
            (uintmax_t)item.st_ino != strtoumax(argv[5], NULL, 10)) return 2;
        int dest = openat(parent, leaf, O_RDWR | O_NOFOLLOW | O_NONBLOCK);
        int temp = openat(root, stage, O_RDWR | O_NOFOLLOW | O_NONBLOCK);
        struct stat old, fresh;
        if (dest < 0 || temp < 0 || fstat(dest, &old) || fstat(temp, &fresh) ||
            !S_ISREG(old.st_mode) || !S_ISREG(fresh.st_mode) || old.st_dev != base.st_dev ||
            fresh.st_dev != base.st_dev || old.st_nlink != 1 || fresh.st_nlink != 1 ||
            (uintmax_t)fresh.st_ino != strtoumax(argv[8], NULL, 10) || fresh.st_size != strtoll(argv[9], NULL, 10) ||
            (uintmax_t)old.st_ino != strtoumax(argv[10], NULL, 10) || change_ns(&old) != strtoimax(argv[11], NULL, 10) ||
            copy_permissions(dest, temp, &old) || fsync(temp)) return 2;
        if (fstatat(root, stage, &item, AT_SYMLINK_NOFOLLOW) || item.st_dev != fresh.st_dev || item.st_ino != fresh.st_ino ||
            item.st_nlink != 1 || fstatat(parent, leaf, &item, AT_SYMLINK_NOFOLLOW) ||
            item.st_dev != old.st_dev || item.st_ino != old.st_ino || change_ns(&item) != change_ns(&old)) return 2;
        return renameat(root, stage, parent, leaf) ? 2 : 0;
    }
    if (argc == 10 && !strcmp(argv[6], "publish")) {
        const char *stage = argv[7];
        if (!valid_part(leaf) || !valid_part(stage) || strncmp(stage, ".givetron-upload-", 17) ||
            fstat(parent, &item) || (uintmax_t)item.st_ino != strtoumax(argv[5], NULL, 10) ||
            fstatat(root, stage, &item, AT_SYMLINK_NOFOLLOW) || !S_ISREG(item.st_mode) || item.st_nlink != 1 ||
            (uintmax_t)item.st_ino != strtoumax(argv[8], NULL, 10) || item.st_size != strtoll(argv[9], NULL, 10)) return 2;
#ifdef __APPLE__
        int result = renameatx_np(root, stage, parent, leaf, RENAME_EXCL);
#else
        int result = syscall(SYS_renameat2, root, stage, parent, leaf, RENAME_NOREPLACE);
#endif
        if (!result) return 0;
        return errno == EEXIST || errno == ENOTEMPTY ? 4 : 2;
    }
    if (argc == 10) return 2;
    if (argc == 7 && !strcmp(argv[6], "mkdir")) {
        if (!valid_part(leaf) || fstat(parent, &item) || (uintmax_t)item.st_ino != strtoumax(argv[5], NULL, 10)) return 2;
        if (!mkdirat(parent, leaf, 0755)) return 0;
        return errno == EEXIST ? 4 : 2;
    }
    if (!valid_part(leaf) || fstatat(parent, leaf, &item, AT_SYMLINK_NOFOLLOW) ||
        !(S_ISREG(item.st_mode) || S_ISLNK(item.st_mode)) || item.st_dev != base.st_dev ||
        (uintmax_t)item.st_ino != strtoumax(argv[5], NULL, 10)) return 2;
#ifdef __APPLE__
    struct timespec changed = item.st_ctimespec;
#else
    struct timespec changed = item.st_ctim;
#endif
    if ((int64_t)changed.tv_sec * INT64_C(1000000000) + changed.tv_nsec != strtoimax(argv[6], NULL, 10)) return 2;
    if (argc == 7) return unlinkat(parent, leaf, 0) ? 2 : 0;
#ifdef __APPLE__
    return renameatx_np(parent, leaf, parent, argv[7], RENAME_EXCL) ? 2 : 0;
#else
    return syscall(SYS_renameat2, parent, leaf, parent, argv[7], RENAME_NOREPLACE) ? 2 : 0;
#endif
}
