import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	chmod,
	copyFile,
	cp,
	lstat,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	rmdir,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
	authorizationSnapshot,
	profileIdentity,
	profilePath,
	verifyUpgrade,
} from "./upgrade-authorization.mjs";

const marker = ".recordly-local-install.json";
const digest = async (file) =>
	createHash("sha256")
		.update(await readFile(file))
		.digest("hex");
const inspect = async (path) =>
	lstat(path).catch((e) => {
		if (e.code !== "ENOENT") throw e;
		return null;
	});

export function desktopPaths(home, env, platform) {
	const win = platform === "win32";
	const bin = join(home, ".local", "bin");
	return {
		app: win
			? join(env.LOCALAPPDATA, "Programs", "Recordly Local")
			: join(home, ".local", "opt", "recordly"),
		launcher: win ? join(env.APPDATA, "npm", "recordly.exe") : join(bin, "recordly"),
		shortcut: win
			? join(
					env.APPDATA,
					"Microsoft",
					"Windows",
					"Start Menu",
					"Programs",
					"Recordly Local.lnk",
				)
			: join(
					env.XDG_DATA_HOME || join(home, ".local", "share"),
					"applications",
					"recordly-local.desktop",
				),
		skill: join(home, ".agents", "skills", "recordly", "SKILL.md"),
	};
}

async function linuxSandbox(folder) {
	// Ubuntu may require a system-managed Chromium sandbox. Never change host
	// security policy or set privileged bits on user-controlled executables.
	const restricted = await readFile(
		"/proc/sys/kernel/apparmor_restrict_unprivileged_userns",
		"utf8",
	).catch(() => "0");
	if (restricted.trim() !== "1") return;
	for (const candidate of [
		"/opt/google/chrome/chrome-sandbox",
		"/usr/lib/chromium/chrome-sandbox",
	]) {
		const info = await inspect(candidate);
		if (!info?.isFile() || info.uid !== 0 || !(info.mode & 0o4000) || info.mode & 0o022)
			continue;
		const dest = join(folder, "chrome-sandbox");
		await rm(dest, { force: true });
		await symlink(candidate, dest);
		return;
	}
	throw Error("系统限制用户命名空间，需要系统管理的 Chrome 或 Chromium 沙箱。");
}

function recordPath(home, env, platform) {
	return join(
		platform === "win32" ? env.LOCALAPPDATA : join(home, ".local", "share"),
		"my-cua",
		"software",
		"recordly.environment.json",
	);
}

function currentPaths() {
	return desktopPaths(homedir(), process.env, process.platform);
}

async function verifyBundle(paths) {
	const runtime = join(paths.app, "resources", "recordly-mcp");
	for (const file of ["server.mjs", "cli.mjs"]) {
		if (!(await inspect(join(runtime, file)))?.isFile()) throw Error("缺少 MCP 组件 " + file);
	}
	const version = execFileSync(paths.launcher, ["--version"], {
		encoding: "utf8",
		windowsHide: true,
		timeout: 15000,
	}).trim();
	if (!/^Recordly 2[.]\d+[.]\d+$/.test(version)) throw Error("命令行验证失败");
	return version.slice("Recordly ".length);
}

// A per-user installation belongs to the desktop user, independently of the image.
export function environmentRecord(paths, version, current, platform = process.platform) {
	const app = join(paths.app, platform === "win32" ? "Recordly.exe" : "recordly");
	const entrypoints = [paths.launcher, app];
	const mcp = { id: "recordly", transport: "stdio", entrypoint: 0, args: ["serve", "cli"] };
	const previous = current && JSON.parse(current);
	if (previous) {
		const entry = previous.entries?.[0];
		if (
			previous.entries?.length !== 1 ||
			entry?.id !== "recordly" ||
			entry.scope !== "user" ||
			!isDeepStrictEqual(entry.entrypoints, entrypoints) ||
			(entry.mcp != null && !isDeepStrictEqual(entry.mcp, mcp))
		)
			throw Error("CUA 应用或 MCP 入口发生变化，保留原登记。");
	}
	const recordedAt =
		previous?.entries[0].version === version ? previous.recorded_at : new Date().toISOString();
	return (
		JSON.stringify({
			schema_version: 2,
			writer: "desktop_install",
			operation_id: null,
			machine_id: null,
			recorded_at: recordedAt,
			entries: [
				{
					id: "recordly",
					scope: "user",
					version,
					artifact_sha256: null,
					artifact_format: null,
					entrypoints,
					mcp,
					purpose: "Record an application window and edit or export video.",
					usage: {
						environment:
							"Open Recordly in this desktop session. Check the CLI grant with doctor. Use the bundled MCP client for an authorized foreground window. For persistent stdio use serve cli.",
						examples: [
							"<entrypoint> doctor",
							"<entrypoint> list",
							"<entrypoint> describe list_windows",
							"<entrypoint> call native_recording_status",
							"<entrypoint> record 5 -",
							"<entrypoint> serve cli",
						],
					},
				},
			],
		}) + "\n"
	);
}

async function ownedFiles(paths, note) {
	if (note.product !== "local.recordly.desktop") throw Error("安装目标不是本机版");
	for (const [key, file] of Object.entries(paths)) {
		if (key === "app") continue;
		if ((await inspect(dirname(file)))?.isSymbolicLink()) throw Error("安装目录为符号链接");
		const info = await inspect(file);
		if (info && (!info.isFile() || (await digest(file)) !== note[key]))
			throw Error("保留已存在或被修改的文件 " + file);
	}
}

async function installed() {
	const paths = currentPaths();
	if (!(await inspect(paths.app))?.isDirectory()) throw Error("未找到本机版");
	const note = JSON.parse(await readFile(join(paths.app, marker), "utf8"));
	paths.record = recordPath(homedir(), process.env, process.platform);
	await ownedFiles(paths, note);
	return { paths, note };
}

// Also used to adopt a verified installation made before software discovery.
export async function registerDesktop() {
	const { paths, note } = await installed();
	profileIdentity(profilePath(), note.profile);
	const version = await verifyBundle(paths);
	const skill = await readFile("skills/recordly/SKILL.md");
	const current = (await inspect(paths.record)) && (await readFile(paths.record, "utf8"));
	const record = environmentRecord(paths, version, current);
	const additions = {};
	if (!(await inspect(paths.skill)) || !(await readFile(paths.skill)).equals(skill))
		additions.skill = skill;
	if (current !== record) additions.record = record;
	if (!Object.keys(additions).length) return;
	const saved = [],
		placed = [],
		temporary = [];
	try {
		for (const [key, value] of Object.entries({ ...additions, marker: null })) {
			const dest = key === "marker" ? join(paths.app, marker) : paths[key];
			await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
			if ((await inspect(dirname(dest)))?.isSymbolicLink()) throw Error("安装目录为符号链接");
			const tmp = dest + "." + randomUUID();
			temporary.push(tmp);
			await writeFile(tmp, value ?? JSON.stringify(note), { mode: 0o600, flag: "wx" });
			if (key !== "marker") note[key] = await digest(tmp);
			if (await inspect(dest)) {
				await rename(dest, tmp + ".bak");
				saved.push([dest, tmp + ".bak"]);
			}
			await rename(tmp, dest);
			placed.push(dest);
		}
	} catch (e) {
		for (const dest of placed.reverse()) await rm(dest, { force: true });
		for (const [dest, bak] of saved.reverse()) await rename(bak, dest);
		throw e;
	} finally {
		for (const tmp of temporary) await rm(tmp, { force: true });
	}
	for (const [, bak] of saved) await rm(bak, { force: true });
}

export async function uninstallDesktop() {
	const { paths } = await installed();
	await ensureStopped(paths);
	const saved = [];
	try {
		for (const dest of Object.values(paths).reverse()) {
			if (!(await inspect(dest))) continue;
			const bak = dest + "." + randomUUID() + ".remove";
			await rename(dest, bak);
			saved.push([dest, bak]);
		}
	} catch (e) {
		for (const [dest, bak] of saved.reverse()) await rename(bak, dest);
		throw e;
	}
	for (const [, bak] of saved) await rm(bak, { recursive: true, force: true });
	await rmdir(dirname(paths.skill)).catch((e) => {
		if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(e.code)) throw e;
	});
}

async function ensureStopped(paths) {
	if (process.platform === "win32") {
		execFileSync(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"if (Get-Process Recordly -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:APP_EXE }) { throw 'Exit Recordly first' }",
			],
			{
				windowsHide: true,
				env: { ...process.env, APP_EXE: join(paths.app, "Recordly.exe") },
			},
		);
		return;
	}
	const exe = await stat(join(paths.app, "recordly"));
	for (const name of await readdir("/proc")) {
		if (!/^\d+$/.test(name)) continue;
		const proc = await stat(join("/proc", name, "exe")).catch(() => null);
		if (proc && proc.ino === exe.ino && proc.dev === exe.dev)
			throw Error("请先退出正在运行的 Recordly");
	}
}

export async function installDesktop(folder, cli) {
	const win = process.platform === "win32";
	if (win && !(await inspect(join(folder, "resources", "recordly-gui.node")))?.isFile())
		throw Error("缺少 Windows 桌面启动模块，请重新构建本机版。");
	const paths = currentPaths();
	const softwareRoot = win
		? join(process.env.ProgramData, "my-cua", "software")
		: "/var/lib/my-cua/software";
	const record = recordPath(homedir(), process.env, process.platform);
	if ((await inspect(softwareRoot)) || (await inspect(record))) paths.record = record;
	const appExe = win ? "Recordly.exe" : "recordly";
	const entries = Object.entries(paths);
	const stage = randomUUID();
	const staged = {};
	const saved = [],
		placed = [];
	const existing = await inspect(paths.app);
	let old = {};
	if (existing) {
		if (!existing.isDirectory()) throw Error("安装位置已被占用");
		old = JSON.parse(await readFile(join(paths.app, marker), "utf8"));
		if (old.product !== "local.recordly.desktop") throw Error("安装目标不是本机版");
	}
	for (const [key, file] of entries) {
		await mkdir(dirname(file), { recursive: true, mode: 0o700 });
		if ((await inspect(dirname(file)))?.isSymbolicLink()) throw Error("安装目录为符号链接");
		const info = await inspect(file);
		if (key !== "app" && info && (!info.isFile() || (await digest(file)) !== old[key]))
			throw Error("保留已存在或被修改的文件 " + file);
		staged[key] = file + "." + stage + (win && key === "shortcut" ? ".lnk" : ".tmp");
	}
	if (existing) await ensureStopped(paths);
	const profile = profilePath();
	const profileId = profileIdentity(profile, old.profile);
	const before = await authorizationSnapshot(profile);
	try {
		await cp(folder, staged.app, {
			recursive: true,
			verbatimSymlinks: true,
			errorOnExist: true,
			force: false,
		});
		await copyFile("skills/recordly/SKILL.md", staged.skill);
		await chmod(staged.skill, 0o600);
		if (win) {
			await copyFile(cli, staged.launcher);
			execFileSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"$ErrorActionPreference='Stop'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:SHORTCUT); $s.TargetPath=$env:APP_EXE; $s.Save()",
				],
				{
					windowsHide: true,
					env: {
						...process.env,
						SHORTCUT: staged.shortcut,
						APP_EXE: join(paths.app, appExe),
					},
				},
			);
		} else {
			await linuxSandbox(staged.app);
			await copyFile("scripts/recordly-linux.sh", staged.launcher);
			await chmod(staged.launcher, 0o755);
			const exe = join(paths.app, appExe);
			if (/[\r\n"\\$%\x60]/.test(exe)) throw Error("当前目录名不适用于桌面快捷方式");
			await writeFile(
				staged.shortcut,
				[
					"[Desktop Entry]",
					"Name=Recordly",
					"Type=Application",
					'Exec="' + exe + '"',
					"Categories=AudioVideo;",
					"Terminal=false",
					"",
				].join("\n"),
				{ mode: 0o644 },
			);
		}
		const note = { product: "local.recordly.desktop", profile: profileId };
		for (const [key, file] of entries) {
			if (key === "record") continue;
			if (key !== "app") note[key] = await digest(staged[key]);
			if (await inspect(file)) {
				const backup = file + "." + stage + ".bak";
				await rename(file, backup);
				saved.push([file, backup]);
			}
			await rename(staged[key], file);
			placed.push(file);
		}
		const version = await verifyBundle(paths);
		await verifyUpgrade(profile, paths.launcher, before);
		if (paths.record) {
			const current = (await inspect(paths.record)) && (await readFile(paths.record, "utf8"));
			const next = environmentRecord(paths, version, current);
			if (next === current) note.record = old.record;
			else {
				await writeFile(staged.record, next, { flag: "wx", mode: 0o600 });
				note.record = await digest(staged.record);
				if (current !== null) {
					const bak = staged.record + ".bak";
					await rename(paths.record, bak);
					saved.push([paths.record, bak]);
				}
				await rename(staged.record, paths.record);
				placed.push(paths.record);
			}
		}
		await writeFile(join(paths.app, marker), JSON.stringify(note), { flag: "wx", mode: 0o600 });
		console.log(version, join(paths.app, appExe), paths.launcher, paths.skill);
		if (saved.length) console.log("旧版本备份后缀", stage + ".bak");
	} catch (error) {
		for (const file of placed.reverse()) await rm(file, { recursive: true, force: true });
		for (const [file, backup] of saved.reverse()) await rename(backup, file);
		throw error;
	} finally {
		for (const file of Object.values(staged)) await rm(file, { recursive: true, force: true });
	}
}
