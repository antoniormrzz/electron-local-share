// Lock the root and every parent against rename, deletion and reparse-point changes.
// Use the verified leaf handle for the edit. Windows closes every handle on exit.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <winternl.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <limits.h>
#include <stdio.h>
#ifndef FILE_OPEN_REPARSE_POINT
#define FILE_OPEN_REPARSE_POINT 0x00200000
#endif
#pragma comment(lib, "ntdll.lib")
#pragma comment(lib, "advapi32.lib")
#include <stdlib.h>
#include <wchar.h>

static int part_ok(const wchar_t *p) {
    return *p && !wcspbrk(p, L"/\\:*?\"<>|") && wcscmp(p, L".") && wcscmp(p, L"..") &&
           p[wcslen(p)-1] != L'.' && p[wcslen(p)-1] != L' ';
}

// NtOpenFile resolves one component relative to the locked parent handle.
static HANDLE open_child(HANDLE parent, wchar_t *name, DWORD access, DWORD sharing, BY_HANDLE_FILE_INFORMATION *info) {
    size_t bytes = wcslen(name) * sizeof(wchar_t);
    if (bytes > USHRT_MAX) return INVALID_HANDLE_VALUE;
    UNICODE_STRING part = { (USHORT)bytes, (USHORT)bytes, name };
    OBJECT_ATTRIBUTES attributes;
    ZeroMemory(&attributes, sizeof(attributes));
    attributes.Length = sizeof(attributes);
    attributes.ObjectName = &part;
    attributes.RootDirectory = parent;
    attributes.Attributes = OBJ_CASE_INSENSITIVE;
    HANDLE file;
    IO_STATUS_BLOCK status;
    NTSTATUS opened = NtOpenFile(&file, access | FILE_READ_ATTRIBUTES | SYNCHRONIZE, &attributes, &status,
                   sharing, FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT);
    if (opened < 0) {
        SetLastError(RtlNtStatusToDosError(opened));
        return INVALID_HANDLE_VALUE;
    }
    if (!GetFileInformationByHandle(file, info)) return INVALID_HANDLE_VALUE;
    return file;
}

static HANDLE lock_child(HANDLE parent, wchar_t *name, DWORD access, BY_HANDLE_FILE_INFORMATION *info) {
    return open_child(parent, name, access, FILE_SHARE_READ, info);
}

static PSECURITY_DESCRIPTOR file_security(HANDLE file) {
    const SECURITY_INFORMATION fields = OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
    DWORD size = 0;
    GetKernelObjectSecurity(file, fields, NULL, 0, &size);
    if (!size) return NULL;
    PSECURITY_DESCRIPTOR sd = malloc(size);
    if (sd && !GetKernelObjectSecurity(file, fields, sd, size, &size)) {
        free(sd);
        return NULL;
    }
    return sd;
}

static int copy_security(HANDLE from, HANDLE to) {
    PSECURITY_DESCRIPTOR original = file_security(from), stage = file_security(to);
    PSID owner, staged_owner, group, staged_group;
    SECURITY_DESCRIPTOR_CONTROL control, staged_control;
    PACL acl, staged_acl;
    BOOL unused, present, staged_present;
    DWORD revision;
    BOOL ok = FALSE;
    if (!original || !stage ||
        !GetSecurityDescriptorOwner(original, &owner, &unused) || !GetSecurityDescriptorOwner(stage, &staged_owner, &unused) ||
        !GetSecurityDescriptorGroup(original, &group, &unused) || !GetSecurityDescriptorGroup(stage, &staged_group, &unused) ||
        !owner || !staged_owner || !group || !staged_group ||
        !GetSecurityDescriptorControl(original, &control, &revision) || !GetSecurityDescriptorControl(stage, &staged_control, &revision) ||
        !GetSecurityDescriptorDacl(original, &present, &acl, &unused) ||
        !GetSecurityDescriptorDacl(stage, &staged_present, &staged_acl, &unused)) goto done;

    SECURITY_INFORMATION fields = 0;
    if (!EqualSid(owner, staged_owner)) fields |= OWNER_SECURITY_INFORMATION;
    if (!EqualSid(group, staged_group)) fields |= GROUP_SECURITY_INFORMATION;
    if (((control ^ staged_control) & (SE_DACL_PROTECTED | SE_DACL_AUTO_INHERITED)) ||
        present != staged_present || (acl == NULL) != (staged_acl == NULL) ||
        (acl && (acl->AclSize != staged_acl->AclSize || memcmp(acl, staged_acl, acl->AclSize)))) {
        fields |= DACL_SECURITY_INFORMATION;
        fields |= (control & SE_DACL_PROTECTED) ? PROTECTED_DACL_SECURITY_INFORMATION : UNPROTECTED_DACL_SECURITY_INFORMATION;
        if ((control & SE_DACL_AUTO_INHERITED) &&
            !SetSecurityDescriptorControl(original, SE_DACL_AUTO_INHERIT_REQ, SE_DACL_AUTO_INHERIT_REQ)) goto done;
    }
    ok = !fields || SetKernelObjectSecurity(to, fields, original);
done:
    free(original);
    free(stage);
    return ok;
}

static int save_failure(DWORD error) {
    switch (error) {
        case ERROR_SHARING_VIOLATION: case ERROR_LOCK_VIOLATION: return 6;
        case ERROR_ACCESS_DENIED: case ERROR_WRITE_PROTECT: return 7;
        case ERROR_INVALID_FUNCTION: case ERROR_NOT_SUPPORTED: case ERROR_INVALID_PARAMETER: return 9;
        default: return 2;
    }
}

static uint64_t index_of(BY_HANDLE_FILE_INFORMATION *info) {
    return ((uint64_t)info->nFileIndexHigh << 32) | info->nFileIndexLow;
}

// Windows opens the destination directory for writing during a cross-directory
// rename. Keep the directory pinned and nonempty while allowing that second open.
// Both the guard entry and the directory handles are released on process exit.
static HANDLE publication_directory(HANDLE ancestor, wchar_t *part, HANDLE directory, const wchar_t *stage_name) {
    UNICODE_STRING name;
    RtlInitUnicodeString(&name, stage_name);
    OBJECT_ATTRIBUTES attrs;
    InitializeObjectAttributes(&attrs, &name, OBJ_CASE_INSENSITIVE, directory, NULL);
    IO_STATUS_BLOCK io;
    HANDLE guard;
    NTSTATUS created = NtCreateFile(&guard, DELETE | SYNCHRONIZE, &attrs, &io, NULL,
            FILE_ATTRIBUTE_TEMPORARY, 0, FILE_CREATE, FILE_NON_DIRECTORY_FILE |
            FILE_DELETE_ON_CLOSE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
            NULL, 0);
    if (created < 0) {
        fprintf(stderr, "Destination guard: NTSTATUS %08lx\n", (unsigned long)created);
        return INVALID_HANDLE_VALUE;
    }
    BY_HANDLE_FILE_INFORMATION before, after;
    HANDLE pinned = open_child(ancestor, part, FILE_TRAVERSE, FILE_SHARE_READ | FILE_SHARE_WRITE, &after);
    if (pinned == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(directory, &before) ||
        after.dwVolumeSerialNumber != before.dwVolumeSerialNumber || index_of(&after) != index_of(&before) ||
        !(after.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || (after.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT))
        return INVALID_HANDLE_VALUE;
    CloseHandle(directory);
    return pinned;
}

int wmain(int argc, wchar_t **argv) {
    if ((argc != 7 && argc != 8 && argc != 10 && argc != 12) || (argc == 8 && !part_ok(argv[7]))) return 2;
    BY_HANDLE_FILE_INFORMATION info;
    HANDLE parent = CreateFileW(argv[1], FILE_TRAVERSE | FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
        NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (parent == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(parent, &info)) return 2;
    if (!(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
        index_of(&info) != _wcstoui64(argv[3], NULL, 10)) return 2;
    HANDLE root = parent;
    int inspect_dir = argc == 7 && !wcscmp(argv[6], L"inspect-directory");
    int inspect_file = argc == 7 && !wcscmp(argv[6], L"inspect-file");
    if (inspect_dir && !*argv[4])
        return index_of(&info) == _wcstoui64(argv[5], NULL, 10) ? 0 : 2;
    HANDLE ancestor = NULL;
    wchar_t *directory_part = NULL, *leaf = argv[4], *slash;
    while ((slash = wcschr(leaf, L'/'))) {
        *slash = 0;
        if (!part_ok(leaf)) return 2;
        ancestor = parent;
        directory_part = leaf;
        parent = lock_child(parent, leaf, FILE_TRAVERSE, &info);
        if (parent == INVALID_HANDLE_VALUE || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
            (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return 2;
        leaf = slash + 1;
    }
    if (!part_ok(leaf)) return 2;
    if (inspect_dir || inspect_file) {
        HANDLE leaf_handle = open_child(parent, leaf, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, &info);
        if (leaf_handle == INVALID_HANDLE_VALUE || info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
            index_of(&info) != _wcstoui64(argv[5], NULL, 10) || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT))
            return 2;
        if (inspect_dir) return (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ? 0 : 2;
        return !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && GetFileType(leaf_handle) == FILE_TYPE_DISK &&
               info.nNumberOfLinks == 1 ? 0 : 2;
    }
    if (argc == 7 && !wcscmp(argv[6], L"stage")) {
        if (parent != root || wcsncmp(leaf, L".givetron-upload-", 17)) return 2;
        UNICODE_STRING part;
        RtlInitUnicodeString(&part, leaf);
        OBJECT_ATTRIBUTES attributes;
        InitializeObjectAttributes(&attributes, &part, OBJ_CASE_INSENSITIVE, root, NULL);
        IO_STATUS_BLOCK status;
        HANDLE stage;
        if (NtCreateFile(&stage, DELETE | GENERIC_WRITE | FILE_READ_ATTRIBUTES | SYNCHRONIZE, &attributes,
            &status, NULL, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_CREATE,
            FILE_NON_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT, NULL, 0) < 0 ||
            !GetFileInformationByHandle(stage, &info)) return 2;
        printf("%llu\n", (unsigned long long)index_of(&info));
        fflush(stdout);
        char confirmed;
        DWORD count, written;
        if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), &confirmed, 1, &count, NULL) || count != 1 || confirmed != 'W') {
            FILE_DISPOSITION_INFO disposition = {TRUE};
            SetFileInformationByHandle(stage, FileDispositionInfo, &disposition, sizeof(disposition));
            return 2;
        }
        char buffer[65536];
        for (;;) {
            if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), buffer, sizeof(buffer), &count, NULL)) {
                if (GetLastError() == ERROR_BROKEN_PIPE) break;
                return 2;
            }
            if (!count) break;
            if (!WriteFile(stage, buffer, count, &written, NULL) || written != count)
                return GetLastError() == ERROR_DISK_FULL ? 5 : 2;
        }
        return FlushFileBuffers(stage) ? 0 : 2;
    }
    if (argc == 7 && !wcscmp(argv[6], L"mkdir")) {
        if (index_of(&info) != _wcstoui64(argv[5], NULL, 10)) return 2;
        UNICODE_STRING part;
        RtlInitUnicodeString(&part, leaf);
        OBJECT_ATTRIBUTES attributes;
        InitializeObjectAttributes(&attributes, &part, OBJ_CASE_INSENSITIVE, parent, NULL);
        IO_STATUS_BLOCK status;
        HANDLE directory;
        NTSTATUS result = NtCreateFile(&directory, FILE_READ_ATTRIBUTES | SYNCHRONIZE, &attributes,
            &status, NULL, FILE_ATTRIBUTE_DIRECTORY, FILE_SHARE_READ, FILE_CREATE,
            FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT, NULL, 0);
        if (result < 0) return result == (NTSTATUS)0xC0000035L ? 4 : 2;
        CloseHandle(directory);
        return 0;
    }
    int replacing = argc == 12;
    int publishing = argc == 10 || replacing;
    HANDLE original = INVALID_HANDLE_VALUE;
    if (replacing) {
        BY_HANDLE_FILE_INFORMATION old;
        FILE_BASIC_INFO attrs;
        original = open_child(parent, leaf, READ_CONTROL | FILE_WRITE_DATA, FILE_SHARE_READ | FILE_SHARE_DELETE, &old);
        if (original == INVALID_HANDLE_VALUE) return save_failure(GetLastError());
        if (old.dwFileAttributes & FILE_ATTRIBUTE_READONLY) return 7;
        if (old.nNumberOfLinks != 1 ||
            (old.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) ||
            index_of(&old) != _wcstoui64(argv[10], NULL, 10) || !GetFileInformationByHandleEx(original, FileBasicInfo, &attrs, sizeof(attrs)) ||
            (attrs.ChangeTime.QuadPart - 116444736000000000LL) * 100 != _wcstoi64(argv[11], NULL, 10)) return 2;
    }
    if (publishing && (wcscmp(argv[6], replacing ? L"replace" : L"publish") || !part_ok(argv[7]) ||
        wcsncmp(argv[7], L".givetron-upload-",17) || index_of(&info) != _wcstoui64(argv[5],NULL,10))) return 2;
    HANDLE file = lock_child(publishing ? root : parent, publishing ? argv[7] : leaf, DELETE | (replacing ? READ_CONTROL | MAXIMUM_ALLOWED : 0), &info);
    if (file == INVALID_HANDLE_VALUE) return replacing ? save_failure(GetLastError()) : 2;
    if (info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
        index_of(&info) != _wcstoui64(argv[publishing ? 8 : 5], NULL, 10)) return 2;
    if (publishing && (info.nNumberOfLinks != 1 || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        (((uint64_t)info.nFileSizeHigh << 32) | info.nFileSizeLow) != _wcstoui64(argv[9], NULL, 10))) return 2;
    if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        FILE_ATTRIBUTE_TAG_INFO tag;
        if (!GetFileInformationByHandleEx(file, FileAttributeTagInfo, &tag, sizeof(tag)) ||
            (tag.ReparseTag != IO_REPARSE_TAG_SYMLINK && tag.ReparseTag != IO_REPARSE_TAG_MOUNT_POINT)) return 2;
    } else if (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) return 2;
    FILE_BASIC_INFO basic;
    if (!publishing && (!GetFileInformationByHandleEx(file, FileBasicInfo, &basic, sizeof(basic)) ||
        (basic.ChangeTime.QuadPart - 116444736000000000LL) * 100 != _wcstoi64(argv[6], NULL, 10))) return 2;
    if (argc == 7) {
        FILE_DISPOSITION_INFO disposition = { TRUE };
        return SetFileInformationByHandle(file, FileDispositionInfo, &disposition, sizeof(disposition)) ? 0 : 2;
    }
    // FileRenameInformation supports a relative destination with RootDirectory.
    const wchar_t *target = publishing ? leaf : argv[7];
    DWORD bytes = (DWORD)(wcslen(target) * sizeof(wchar_t));
    DWORD size = sizeof(FILE_RENAME_INFO) + bytes;
    FILE_RENAME_INFO *rename = calloc(1, size);
    if (!rename) return 2;
    if (replacing) {
        if (!copy_security(original, file)) return 8;
        BY_HANDLE_FILE_INFORMATION last;
        HANDLE current = open_child(parent, leaf, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, &last);
        if (current == INVALID_HANDLE_VALUE || index_of(&last) != _wcstoui64(argv[10], NULL, 10) ||
            last.nNumberOfLinks != 1 || (last.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return 2;
        rename->ReplaceIfExists = TRUE;
    }
    // A simple same-directory rename resolves against the source handle's parent.
    // Supplying a directory handle there causes a conflicting second open.
    if (publishing && parent != root) {
        rename->RootDirectory = publication_directory(ancestor, directory_part, parent, argv[7]);
        if (rename->RootDirectory == INVALID_HANDLE_VALUE) return 2;
    }
    rename->FileNameLength = bytes;
    memcpy(rename->FileName, target, bytes);
    IO_STATUS_BLOCK status;
    typedef NTSTATUS (NTAPI *SetInfo)(HANDLE, PIO_STATUS_BLOCK, PVOID, ULONG, ULONG);
    SetInfo set_info = (SetInfo)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtSetInformationFile");
    if (!set_info) return 3;
    // FileRenameInformationEx allows replacement while our verified destination
    // handles remain open with FILE_SHARE_DELETE (Windows 10 and later).
    if (replacing) {
        ULONG flags = 3; // FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS
        memcpy(rename, &flags, sizeof(flags));
    }
    NTSTATUS result = set_info(file, &status, rename, size, replacing ? 65 : 10);
    if (result < 0) fprintf(stderr, "File rename: NTSTATUS %08lx\n", (unsigned long)result);
    if (result >= 0) return 0;
    if (result == (NTSTATUS)0xC0000035L) return 4;
    return replacing ? save_failure(RtlNtStatusToDosError(result)) : 2;
}
