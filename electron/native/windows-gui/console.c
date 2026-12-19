// Electron can attach a GUI process to its parent's console before loading JS.
// Closing a ConPTY then delivers CTRL_CLOSE_EVENT to the desktop app, even
// when it has a window. Only the packaged GUI loads this module. The CLI and
// MCP use Electron's run-as-Node entry point and keep their stdio handles.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <node_api.h>

NAPI_MODULE_INIT() {
    (void)env;
    if (!FreeConsole()) {
        OutputDebugStringW(L"Recordly: FreeConsole failed");
    }
    return exports;
}
