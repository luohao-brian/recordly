import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { desktopPaths, environmentRecord } from "./install-desktop.mjs";
import { authorizationSnapshot, profileIdentity, profilePath } from "./upgrade-authorization.mjs";

test("upgrades pin the original user profile and leave missing and revoked grants alone", async (t) => {
	const home = await mkdtemp(join(tmpdir(), "recordly-upgrade-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	const env = { APPDATA: join(home, "roaming"), XDG_CONFIG_HOME: join(home, "custom") };
	for (const [platform, root] of [
		["darwin", join(home, "Library", "Application Support")],
		["linux", env.XDG_CONFIG_HOME],
		["win32", env.APPDATA],
	]) {
		const profile = profilePath(home, env, platform);
		assert.equal(profile, join(root, "RecordlyDesktop"));
		const id = profileIdentity(profile);
		assert.equal(profileIdentity(profile, id), id);
		assert.throws(() => profileIdentity(profile + "-dev", id), /配置目录/);
		const initial = await authorizationSnapshot(profile);
		await assert.rejects(stat(profile), { code: "ENOENT" });
		await mkdir(join(profile, "mcp"), { recursive: true });
		const file = join(profile, "mcp", "clients.json");
		await writeFile(file, JSON.stringify({ cli: { scope: "read" } }));
		const granted = await authorizationSnapshot(profile);
		assert.notEqual(initial, granted);
		assert.equal(await authorizationSnapshot(profile), granted);
		await writeFile(file, "{}");
		const revoked = await authorizationSnapshot(profile);
		assert.notEqual(revoked, granted);
		await writeFile(join(profile, "library.json"), JSON.stringify({ root: home }));
		assert.notEqual(await authorizationSnapshot(profile), revoked);
		assert.equal(await readFile(file, "utf8"), "{}");
	}
});

test("CUA keeps the same application, launcher and MCP registration on upgrades", () => {
	for (const platform of ["linux", "win32"]) {
		const p = desktopPaths("home", { LOCALAPPDATA: "local", APPDATA: "roaming" }, platform);
		const prior = JSON.parse(environmentRecord(p, "2.0.0", null, platform));
		prior.recorded_at = new Date(0).toISOString();
		const raw = JSON.stringify(prior) + "\n";
		assert.equal(environmentRecord(p, "2.0.0", raw, platform), raw);
		const next = JSON.parse(environmentRecord(p, "2.1.0", raw, platform));
		assert.deepEqual(next.entries[0], { ...prior.entries[0], version: "2.1.0" });
		assert.throws(
			() => environmentRecord({ ...p, launcher: "other" }, "2.1.0", raw, platform),
			/CUA/,
		);
		prior.entries[0].mcp.args = ["serve", "other"];
		assert.throws(() => environmentRecord(p, "2.1.0", JSON.stringify(prior), platform), /CUA/);
	}
});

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
	"failed upgrade rolls back the app and leaves a revocation intact",
	{
		skip: process.platform !== "linux",
	},
	async (t) => {
		const { execFileSync } = await import("node:child_process");
		const home = await mkdtemp(join(tmpdir(), "recordly-transaction-"));
		t.after(() => rm(home, { recursive: true, force: true }));
		const folder = join(home, "linux-unpacked");
		const dir = join(profilePath(home, {}, "linux"), "mcp");
		const registry = join(dir, "clients.json");
		const record = join(home, ".local/share/my-cua/software/recordly.environment.json");
		// The fixture executable is a shell script. Give its isolated installer
		// process a deterministic /proc response without changing the host.
		const fixture = join(home, "fixture-platform.mjs");
		await writeFile(
			fixture,
			`
			import fs from "node:fs/promises";
			import { syncBuiltinESMExports } from "node:module";
			const read = fs.readFile;
			fs.readFile = (file, ...args) =>
				file === "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"
					? Promise.resolve("0")
					: read(file, ...args);
			syncBuiltinESMExports();
		`,
		);
		const run = (action, overrides) =>
			execFileSync(
				process.execPath,
				["--import", pathToFileURL(fixture).href, "scripts/desktop-local.mjs", action],
				{
					env: {
						...process.env,
						HOME: home,
						XDG_CONFIG_HOME: "",
						XDG_DATA_HOME: "",
						RECORDLY_OUTPUT: home,
						...overrides,
					},
					stdio: "pipe",
				},
			);
		await mkdir(dir, { recursive: true });
		const granted = JSON.stringify({ cli: { scope: "read" } });
		await writeFile(registry, granted);
		await mkdir(join(folder, "resources/recordly-mcp"), { recursive: true });
		for (const name of ["cli.mjs", "server.mjs"])
			await writeFile(join(folder, "resources/recordly-mcp", name), "");
		const fakeApp = (version, action = "") =>
			writeFile(
				join(folder, "recordly"),
				[
					"#!/bin/sh",
					"set -eu",
					`if [ "$3" = "--version" ]; then echo "Recordly ${version}"; exit; fi`,
					'[ "$3" = "--verify-upgrade" ] && [ "$2" = "$4" ] || exit 1',
					action,
					"echo 'Recordly grants OK'",
					"",
				].join("\n"),
				{ mode: 0o755 },
			);
		await fakeApp("2.0.0");
		run("install");
		run("register");
		await fakeApp("2.0.1");
		run("install");
		const installed = join(desktopPaths(home, {}, "linux").app, "recordly");
		const current = await readFile(record, "utf8");
		assert.equal(JSON.parse(current).entries[0].version, "2.0.1");
		assert.equal(await readFile(registry, "utf8"), granted);
		assert.throws(() => run("install", { XDG_CONFIG_HOME: join(home, "other") }));
		await fakeApp("2.1.0", `printf '{}' > "$2/clients.json"`);
		assert.throws(() => run("install"), /授权或资料库配置发生变化/);
		assert.match(await readFile(installed, "utf8"), /Recordly 2\.0\.1/);
		assert.equal(await readFile(record, "utf8"), current);
		assert.equal(await readFile(registry, "utf8"), "{}");
	},
);

test(
	"user registration follows the owned CLI, refuses changes and uninstalls only its files",
	{ skip: process.platform !== "linux" },
	async () => {
		const { execFileSync } = await import("node:child_process");
		const { createHash } = await import("node:crypto");
		const home = await mkdtemp(join(tmpdir(), "recordly-home-"));
		const file = join(home, ".local/share/my-cua/software/recordly.environment.json");
		const paths = desktopPaths(home, {}, "linux");
		const run = (action) =>
			execFileSync(process.execPath, ["scripts/desktop-local.mjs", action], {
				env: { ...process.env, HOME: home, XDG_DATA_HOME: "", XDG_CONFIG_HOME: "" },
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
			assert.ok(
				JSON.parse(value).entries[0].usage.examples.includes("<entrypoint> serve cli"),
			);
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
