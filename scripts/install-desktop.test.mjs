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

test(
	"user registration follows the owned CLI, refuses changes and uninstalls only its files",
	{ skip: process.platform !== "linux" },
	async () => {
		const { mkdtemp, mkdir, writeFile, readFile, rm, stat } = await import("node:fs/promises");
		const { tmpdir } = await import("node:os");
		const { execFileSync } = await import("node:child_process");
		const { createHash } = await import("node:crypto");
		const home = await mkdtemp(join(tmpdir(), "recordly-home-"));
		const file = join(home, ".local/share/my-cua/software/recordly.environment.json");
		const paths = desktopPaths(home, {}, "linux");
		const run = (action) =>
			execFileSync(process.execPath, ["scripts/desktop-local.mjs", action], {
				env: { ...process.env, HOME: home, XDG_DATA_HOME: "" },
				stdio: "pipe",
			});
		try {
			const note = { product: "local.recordly.desktop" };
			for (const key of ["launcher", "skill", "shortcut"]) {
				const text = key === "launcher" ? "#!/bin/sh\necho 'Recordly 2.0.0'\n" : "previous";
				await mkdir(join(paths[key], ".."), { recursive: true });
				await writeFile(paths[key], text, { mode: 0o700 });
				note[key] = createHash("sha256").update(text).digest("hex");
			}
			await mkdir(join(paths.app, "resources/recordly-mcp"), { recursive: true });
			await writeFile(join(paths.app, ".recordly-local-install.json"), JSON.stringify(note));
			await writeFile(join(paths.app, "recordly"), "");
			await writeFile(join(paths.app, "resources/recordly-mcp/cli.mjs"), "");
			assert.throws(() => run("register"));
			await assert.rejects(stat(file), { code: "ENOENT" });
			await writeFile(join(paths.app, "resources/recordly-mcp/server.mjs"), "");
			run("register");
			const value = await readFile(file, "utf8");
			assert.equal(JSON.parse(value).entries[0].entrypoints[0], paths.launcher);
			assert.deepEqual(JSON.parse(value).entries[0].mcp, {
				id: "recordly",
				transport: "stdio",
				entrypoint: 0,
				args: ["serve", "cli"],
			});
			assert.ok(JSON.parse(value).entries[0].usage.examples.includes("<entrypoint> serve cli"));
			run("register");
			assert.equal(await readFile(file, "utf8"), value);
			await writeFile(file, "foreign");
			assert.throws(() => run("uninstall"));
			assert.equal(await readFile(file, "utf8"), "foreign");
			await writeFile(file, value);
			run("uninstall");
			for (const path of [file, ...Object.values(paths)])
				await assert.rejects(stat(path), { code: "ENOENT" });
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	},
);
