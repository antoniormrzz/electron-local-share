// Lock the root and every parent against rename, deletion and reparse-point changes.
// Use the verified leaf handle for the edit. Windows closes every handle on exit.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <winternl.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <limits.h>
#ifndef FILE_OPEN_REPARSE_POINT
#define FILE_OPEN_REPARSE_POINT 0x00200000
#endif
#pragma comment(lib, "ntdll.lib")
#include <stdlib.h>
#include <wchar.h>

static int part_ok(const wchar_t *p) {
    return *p && !wcspbrk(p, L"/\\:*?\"<>|") && wcscmp(p, L".") && wcscmp(p, L"..") &&
           p[wcslen(p)-1] != L'.' && p[wcslen(p)-1] != L' ';
}

// NtOpenFile resolves one component relative to the locked parent handle.
static HANDLE lock_child(HANDLE parent, wchar_t *name, DWORD access, BY_HANDLE_FILE_INFORMATION *info) {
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
    if (NtOpenFile(&file, access | FILE_READ_ATTRIBUTES | SYNCHRONIZE, &attributes, &status,
                   FILE_SHARE_READ, FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT) < 0 ||
        !GetFileInformationByHandle(file, info)) return INVALID_HANDLE_VALUE;
    return file;
}

static uint64_t index_of(BY_HANDLE_FILE_INFORMATION *info) {
    return ((uint64_t)info->nFileIndexHigh << 32) | info->nFileIndexLow;
}

int wmain(int argc, wchar_t **argv) {
    if ((argc != 7 && argc != 8) || (argc == 8 && !part_ok(argv[7]))) return 2;
    BY_HANDLE_FILE_INFORMATION info;
    HANDLE parent = CreateFileW(argv[1], FILE_TRAVERSE | FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
        NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (parent == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(parent, &info)) return 2;
    if (!(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
        index_of(&info) != _wcstoui64(argv[3], NULL, 10)) return 2;
    wchar_t *leaf = argv[4], *slash;
    while ((slash = wcschr(leaf, L'/'))) {
        *slash = 0;
        if (!part_ok(leaf)) return 2;
        parent = lock_child(parent, leaf, FILE_TRAVERSE, &info);
        if (parent == INVALID_HANDLE_VALUE || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
            (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return 2;
        leaf = slash + 1;
    }
    if (!part_ok(leaf)) return 2;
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
    HANDLE file = lock_child(parent, leaf, DELETE, &info);
    if (file == INVALID_HANDLE_VALUE || info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
        index_of(&info) != _wcstoui64(argv[5], NULL, 10)) return 2;
    if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        FILE_ATTRIBUTE_TAG_INFO tag;
        if (!GetFileInformationByHandleEx(file, FileAttributeTagInfo, &tag, sizeof(tag)) ||
            (tag.ReparseTag != IO_REPARSE_TAG_SYMLINK && tag.ReparseTag != IO_REPARSE_TAG_MOUNT_POINT)) return 2;
    } else if (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) return 2;
    FILE_BASIC_INFO basic;
    if (!GetFileInformationByHandleEx(file, FileBasicInfo, &basic, sizeof(basic)) ||
        (basic.ChangeTime.QuadPart - 116444736000000000LL) * 100 != _wcstoi64(argv[6], NULL, 10)) return 2;
    if (argc == 7) {
        FILE_DISPOSITION_INFO disposition = { TRUE };
        return SetFileInformationByHandle(file, FileDispositionInfo, &disposition, sizeof(disposition)) ? 0 : 2;
    }
    // FileRenameInformation supports a relative destination with RootDirectory.
    DWORD bytes = (DWORD)(wcslen(argv[7]) * sizeof(wchar_t));
    DWORD size = sizeof(FILE_RENAME_INFO) + bytes;
    FILE_RENAME_INFO *rename = calloc(1, size);
    if (!rename) return 2;
    rename->RootDirectory = parent;
    rename->FileNameLength = bytes;
    memcpy(rename->FileName, argv[7], bytes);
    IO_STATUS_BLOCK status;
    typedef NTSTATUS (NTAPI *SetInfo)(HANDLE, PIO_STATUS_BLOCK, PVOID, ULONG, ULONG);
    SetInfo set_info = (SetInfo)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtSetInformationFile");
    return set_info && set_info(file, &status, rename, size, 10) >= 0 ? 0 : 2;
}
