// A real console executable lets stdio MCP clients spawn the launcher directly.
// Preserve the original quoted argument tail, including JSON and Unicode paths.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#include <stdio.h>

// A short-lived shell can close its console before Electron even loads JS.
// For an explicit GUI launch prevent attachment in WinMain itself. Leave
// normal CLI and MCP launches synchronous with their inherited streams.
static int open_desktop(const wchar_t *exe, wchar_t *cmd, wchar_t *dir) {
    int len = swprintf(cmd, 32768, L"\"%ls\"", exe);
    if (len < 0 || len >= 32768) return 2;
    if (wcscpy_s(dir, 32768, exe)) return 2;
    *wcsrchr(dir, L'\\') = L'\0';
    SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", NULL);
    if (!SetEnvironmentVariableW(L"ELECTRON_NO_ATTACH_CONSOLE", L"1")) return 2;
    STARTUPINFOW si = {0};
    PROCESS_INFORMATION pi = {0};
    si.cb = sizeof(si);
    if (!CreateProcessW(exe, cmd, NULL, NULL, FALSE, 0, NULL, dir, &si, &pi)) {
        fwprintf(stderr, L"Recordly could not open (%lu)\n", GetLastError());
        return 1;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}

int wmain(int argc, wchar_t **argv) {
    wchar_t local[32768], roaming[32768], exe[32768], cmd[32768];
    DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", local, 32768);
    if (!n || n >= 32768) return 2;
    n = GetEnvironmentVariableW(L"APPDATA", roaming, 32768);
    if (!n || n >= 32768) return 2;
    const wchar_t *tail = GetCommandLineW();
    int quoted = 0;
    while (*tail) {
        if (*tail == L'"') quoted = !quoted;
        if (!quoted && (*tail == L' ' || *tail == L'\t')) break;
        ++tail;
    }
    int len = swprintf(exe, 32768, L"%ls\\Programs\\Recordly Local\\Recordly.exe", local);
    if (len < 0 || len >= 32768) return 2;
    SetEnvironmentVariableW(L"NODE_OPTIONS", NULL);
    SetEnvironmentVariableW(L"NODE_PATH", NULL);
    if (argc == 2 && wcscmp(argv[1], L"open") == 0) return open_desktop(exe, cmd, local);
    len = swprintf(cmd, 32768,
        L"\"%ls\" \"%ls\\Programs\\Recordly Local\\resources\\recordly-mcp\\cli.mjs\" "
        L"\"%ls\\RecordlyDesktop\\mcp\"%ls", exe, local, roaming, tail);
    if (len < 0 || len >= 32768) return 2;
    if (!SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", L"1")) return 2;
    STARTUPINFOW si = {0};
    PROCESS_INFORMATION pi = {0};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    if (!CreateProcessW(exe, cmd, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) {
        fwprintf(stderr, L"Recordly could not start (%lu)\n", GetLastError());
        return 1;
    }
    CloseHandle(pi.hThread);
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hProcess);
    return (int)code;
}
