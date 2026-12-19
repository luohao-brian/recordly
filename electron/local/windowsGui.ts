import { createRequire } from "node:module";
import path from "node:path";
import { Writable } from "node:stream";
import { isatty } from "node:tty";

export function detachWindowsGui() {
	// WinMain already attached this process. Keep subsequent Electron children
	// off the terminal as well. CLI and MCP never run the GUI entry point.
	process.env.ELECTRON_NO_ATTACH_CONSOLE = "1";
	// Test the descriptors *before* FreeConsole invalidates them. A late first
	// console.log can otherwise open a SyncWriteStream on a stale handle (EBADF).
	// Preserve real files and pipes, including explicitly redirected diagnostics.
	for (const [name, fd] of [
		["stdout", 1],
		["stderr", 2],
	] as const) {
		if (!isatty(fd)) continue;
		const sink = new Writable({
			write(_chunk, _encoding, done) {
				done();
			},
		});
		Object.defineProperty(process, name, { configurable: true, value: sink });
	}
	createRequire(import.meta.url)(path.join(process.resourcesPath, "recordly-gui.node"));
}
