import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

export function profilePath(home = homedir(), env = process.env, platform = process.platform) {
	const base =
		platform === "win32"
			? env.APPDATA
			: platform === "darwin"
				? join(home, "Library", "Application Support")
				: env.XDG_CONFIG_HOME || join(home, ".config");
	if (!base || !isAbsolute(base)) throw Error("无法确认当前用户的配置目录。");
	return join(base, "RecordlyDesktop");
}

// Only the profile location is pinned in the user installation marker. Never
// save a copy or a digest of the grants there, or restore a revoked grant.
export function profileIdentity(profile, previous) {
	const id = createHash("sha256").update(profile).digest("hex");
	if (previous && previous !== id) throw Error("用户配置目录已改变，保留原安装及授权。");
	return id;
}

export async function authorizationSnapshot(profile) {
	const digest = createHash("sha256");
	for (const file of [join(profile, "mcp", "clients.json"), join(profile, "library.json")]) {
		try {
			const info = await lstat(file);
			if (!info.isFile()) throw Error("授权或资料库配置不是普通文件。");
			digest
				.update(JSON.stringify([info.mode, info.uid, info.size]))
				.update(await readFile(file));
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
			digest.update("missing");
		}
	}
	return digest.digest("hex");
}

export async function verifyUpgrade(profile, launcher, before) {
	let result;
	try {
		result = execFileSync(launcher, ["--verify-upgrade", join(profile, "mcp")], {
			encoding: "utf8",
			stdio: "pipe",
			windowsHide: true,
			timeout: 15000,
		}).trim();
	} catch {
		throw Error("无法核对新版与现有授权的兼容性。");
	}
	if (result !== "Recordly grants OK" || (await authorizationSnapshot(profile)) !== before)
		throw Error("授权或资料库配置发生变化，已中止安装。");
}

// macOS installs signed bundles via Bash. The snapshot only lives in a local
// shell variable and travels back over stdin, never via argv or a backup file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const profile = profilePath();
	if (process.argv[2] === "snapshot") process.stdout.write(await authorizationSnapshot(profile));
	else if (process.argv[2] === "verify") {
		let before = "";
		for await (const chunk of process.stdin) before += chunk;
		await verifyUpgrade(profile, process.argv[3], before);
	} else throw Error("Expected snapshot or verify");
}
