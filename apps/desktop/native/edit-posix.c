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
#include <sandbox.h>
#include <sys/param.h>
#else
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
    __u64 rights = LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_MAKE_REG |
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

int main(int argc, char **argv) {
    // root, root device, root inode, relative source, leaf inode, change ns, new basename
    if ((argc != 7 && argc != 8) || (argc == 8 && !valid_part(argv[7]))) return 2;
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
