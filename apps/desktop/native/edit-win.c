// Lock the root and every parent against rename, deletion and reparse-point changes.
// Use the verified leaf handle for the edit. Windows closes every handle on exit.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <stdint.h>
#include <stdlib.h>
#include <wchar.h>
#include <wctype.h>

static int part_ok(const wchar_t *p) {
    return *p && !wcspbrk(p, L"/\\:*?\"<>|") && wcscmp(p, L".") && wcscmp(p, L"..") &&
           p[wcslen(p)-1] != L'.' && p[wcslen(p)-1] != L' ';
}

static HANDLE lock_entry(const wchar_t *path, DWORD access, BY_HANDLE_FILE_INFORMATION *info) {
    HANDLE h = CreateFileW(path, access | FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
                           NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (h == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(h, info)) return INVALID_HANDLE_VALUE;
    return h;
}

static uint64_t index_of(BY_HANDLE_FILE_INFORMATION *info) {
    return ((uint64_t)info->nFileIndexHigh << 32) | info->nFileIndexLow;
}

int wmain(int argc, wchar_t **argv) {
    if (argc != 8 || !part_ok(argv[7])) return 2;
    size_t cap = wcslen(argv[1]) + wcslen(argv[4]) + wcslen(argv[7]) + 8;
    wchar_t *path = calloc(cap, sizeof(wchar_t));
    if (!path) return 2;
    wcscpy_s(path, cap, argv[1]);
    BY_HANDLE_FILE_INFORMATION info;
    HANDLE parent = lock_entry(path, 0, &info);
    if (parent == INVALID_HANDLE_VALUE || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        info.dwVolumeSerialNumber != _wcstoui64(argv[2], NULL, 10) ||
        index_of(&info) != _wcstoui64(argv[3], NULL, 10)) return 2;
    wchar_t *leaf = argv[4], *slash;
    while ((slash = wcschr(leaf, L'/'))) {
        *slash = 0;
        if (!part_ok(leaf)) return 2;
        wcscat_s(path, cap, L"\\"); wcscat_s(path, cap, leaf);
        parent = lock_entry(path, 0, &info);
        if (parent == INVALID_HANDLE_VALUE || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
            (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return 2;
        leaf = slash + 1;
    }
    if (!part_ok(leaf)) return 2;
    wcscat_s(path, cap, L"\\");
    size_t base = wcslen(path);
    wcscat_s(path, cap, leaf);
    HANDLE file = lock_entry(path, DELETE, &info);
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
    path[base] = 0;
    wcscat_s(path, cap, argv[7]);
    DWORD bytes = (DWORD)(wcslen(path) * sizeof(wchar_t));
    DWORD size = sizeof(FILE_RENAME_INFO) + bytes;
    FILE_RENAME_INFO *rename = calloc(1, size);
    if (!rename) return 2;
    rename->FileNameLength = bytes;
    memcpy(rename->FileName, path, bytes);
    return SetFileInformationByHandle(file, FileRenameInfo, rename, size) ? 0 : 2;
}
