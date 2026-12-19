// Run after building the Windows entry points. No installed desktop or grants
// are needed. Each case has its own child because FreeConsole is process-wide.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { isatty } from "node:tty";

const windows = { skip: process.platform !== "win32" };
const entry = "scripts/windows-gui.test.mjs";
const args = ["--no-warnings", entry];
const probe = process.argv[2];

if (probe === "console" || probe === "pipes") {
	const { detachWindowsGui } = await import("../electron/local/windowsGui.ts");
	process.resourcesPath = resolve(".tmp/local-native/win32-x64");
	const attached = isatty(1);
	detachWindowsGui();
	// Exercise the delayed first write that used to throw EBADF on startup.
	console.log("stdout alive");
	console.error("stderr alive");
	setImmediate(() => {
		assert.equal(process.env.ELECTRON_NO_ATTACH_CONSOLE, "1");
		assert.equal(isatty(1), false);
		assert.equal(attached, probe === "console");
		if (attached) writeFileSync(process.env.PROBE_READY, "ready", { flag: "wx" });
	});
} else {
	test("detaches a real Windows console before the first GUI log", windows, (t) => {
		const dir = mkdtempSync(join(tmpdir(), "recordly-gui-"));
		t.after(() => rmSync(dir, { recursive: true, force: true }));
		const file = join(dir, "ready");
		execFileSync(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`$p = Start-Process -FilePath $env:PROBE_NODE -ArgumentList '${args.join(" ")} console' -WindowStyle Hidden -PassThru -Wait; exit $p.ExitCode`,
			],
			{
				env: { ...process.env, PROBE_NODE: process.execPath, PROBE_READY: file },
				timeout: 20000,
			},
		);
		assert.equal(readFileSync(file, "utf8"), "ready");
	});

	test("preserves redirected stdout and stderr", windows, () => {
		const result = spawnSync(process.execPath, [...args, "pipes"], {
			encoding: "utf8",
			timeout: 15000,
		});
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout.trim(), "stdout alive");
		assert.equal(result.stderr.trim(), "stderr alive");
	});
}
