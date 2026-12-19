import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { accessLevel } from "./authorization.mjs";

const check = async (file, mode) =>
	!!file &&
	access(file, mode).then(
		() => true,
		() => false,
	);
export function permissionIssues(permissions) {
	if (!permissions) return [];
	const issues = [];
	if (permissions.screenRecording !== "granted")
		issues.push(
			"桌面应用尚未取得屏幕录制权限。请在系统设置 → 隐私与安全性 → 屏幕与系统录音中允许 Recordly，然后重启应用。",
		);
	return issues;
}
export function registerDoctor({ tool, root, media, send }) {
	tool(
		"doctor",
		"Check Recordly runtime, permissions, editor connection and local dependencies without opening files or recording.",
		{},
		async () => {
			const [scope, projectsReadable, mediaReadable, mediaWritable, ffmpeg, bridge] =
				await Promise.all([
					accessLevel(),
					check(root, constants.R_OK),
					check(media, constants.R_OK),
					check(media, constants.W_OK),
					promisify(execFile)(process.env.RECORDLY_FFMPEG || "ffmpeg", ["-version"], {
						timeout: 5000,
						windowsHide: true,
					}).then(
						({ stdout }) => stdout.split("\n")[0].slice(0, 140),
						() => null,
					),
					send ? send({ kind: "doctor" }).catch(() => null) : null,
				]);
			return {
				platform: process.platform,
				architecture: process.arch,
				node: process.versions.node,
				scope,
				projectsReadable,
				mediaReadable,
				mediaWritable,
				ffmpeg,
				desktop: bridge ?? { connected: false },
				windowHelper:
					process.platform === "darwin" &&
					process.argv.includes("--capture") &&
					(await check(join(import.meta.dirname, "window-capture"), constants.X_OK)),
				...(bridge?.permissions?.accessibility === false
					? { cursorNote: "辅助功能未启用。可使用基础指针和按键采样，极短点击可能遗漏。" }
					: {}),
				issues: [
					!projectsReadable && "请检查工程目录访问权限",
					media && !mediaReadable && "请检查素材目录访问权限",
					media && !mediaWritable && "请检查素材目录写入权限",
					!ffmpeg && "请检查本机 FFmpeg",
					!bridge && "请启动已连接的 Recordly 应用",
					...permissionIssues(bridge?.permissions),
				].filter(Boolean),
			};
		},
	);
}
