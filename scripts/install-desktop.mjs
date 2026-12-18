import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	chmod,
	copyFile,
	cp,
	lstat,
	mkdir,
	readFile,
	readdir,
	rename,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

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

export async function installDesktop(folder, cli) {
	const win = process.platform === "win32";
	const paths = desktopPaths(homedir(), process.env, process.platform);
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
	if (!win && existing) {
		const exe = await stat(join(paths.app, appExe));
		for (const name of await readdir("/proc")) {
			if (!/^\d+$/.test(name)) continue;
			const proc = await stat(join("/proc", name, "exe")).catch(() => null);
			if (proc && proc.ino === exe.ino && proc.dev === exe.dev)
				throw Error("请先退出正在运行的 Recordly");
		}
	}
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
		const note = { product: "local.recordly.desktop" };
		for (const [key] of entries.slice(1)) note[key] = await digest(staged[key]);
		await writeFile(join(staged.app, marker), JSON.stringify(note));
		for (const [key, file] of entries) {
			if (await inspect(file)) {
				const backup = file + "." + stage + ".bak";
				await rename(file, backup);
				saved.push([file, backup]);
			}
			await rename(staged[key], file);
			placed.push(file);
		}
		const result = execFileSync(paths.launcher, ["--version"], {
			encoding: "utf8",
			windowsHide: true,
			timeout: 15000,
		});
		if (!result.includes("Recordly 2.")) throw Error("命令行验证失败");
		console.log(result.trim(), join(paths.app, appExe), paths.launcher, paths.skill);
		if (saved.length) console.log("旧版本备份后缀", stage + ".bak");
	} catch (error) {
		for (const file of placed.reverse()) await rm(file, { recursive: true, force: true });
		for (const [file, backup] of saved.reverse()) await rename(backup, file);
		throw error;
	} finally {
		for (const file of Object.values(staged)) await rm(file, { recursive: true, force: true });
	}
}
