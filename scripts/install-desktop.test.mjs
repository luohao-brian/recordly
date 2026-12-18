import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { desktopPaths } from "./install-desktop.mjs";

test("Linux installs in the user profile and respects the desktop data directory", () => {
	const p = desktopPaths("home", { XDG_DATA_HOME: "data" }, "linux");
	assert.equal(p.app, join("home", ".local", "opt", "recordly"));
	assert.equal(p.launcher, join("home", ".local", "bin", "recordly"));
	assert.equal(p.shortcut, join("data", "applications", "recordly-local.desktop"));
	assert.equal(p.skill, join("home", ".agents", "skills", "recordly", "SKILL.md"));
});
test("Windows splits the desktop and stdio executable between local and roaming data", () => {
	const p = desktopPaths("home", { LOCALAPPDATA: "local", APPDATA: "roaming" }, "win32");
	assert.equal(p.app, join("local", "Programs", "Recordly Local"));
	assert.equal(p.launcher, join("roaming", "npm", "recordly.exe"));
	assert.equal(
		p.shortcut,
		join("roaming", "Microsoft", "Windows", "Start Menu", "Programs", "Recordly Local.lnk"),
	);
	assert.equal(p.skill, join("home", ".agents", "skills", "recordly", "SKILL.md"));
});
