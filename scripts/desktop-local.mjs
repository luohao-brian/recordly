// Local installation only. No auto-updater or release publishing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { installDesktop, registerDesktop, uninstallDesktop } from "./install-desktop.mjs";

const action = process.argv[2];
if (!["build", "install", "register", "uninstall"].includes(action))
	throw Error("Expected build, install, register or uninstall");
const run = (exe, args) => execFileSync(exe, args, { stdio: "inherit", windowsHide: true });
if (process.platform === "darwin") {
	if (action !== "build" && action !== "install")
		throw Error("This operation requires Windows or Linux");
	run("bash", ["scripts/" + action + "-local.sh"]);
	process.exit(0);
}

const win = process.platform === "win32";
if ((!win && process.platform !== "linux") || process.arch !== "x64")
	throw Error("本机版支持 Apple Silicon macOS、Linux x64 和 Windows x64。");
const output = resolve(process.env.RECORDLY_OUTPUT || ".tmp/local-build");
const folder = join(output, win ? "win-unpacked" : "linux-unpacked");
const cli = resolve(".tmp/recordly-launcher.exe");
const node = (...args) => run(process.execPath, args);
const npm = (...args) => node(process.env.npm_execpath, ...args);
const deps = (...args) => npm("ci", ...args, "--ignore-scripts", "--no-audit", "--no-fund");
const targets = {
	ffmpeg: win ? "ffmpeg-static/ffmpeg.exe" : "ffmpeg-static/ffmpeg",
	ffprobe: win ? "ffprobe-static/bin/win32/x64/ffprobe.exe" : "ffmpeg-static/ffprobe-recordly",
};
async function verifyTools(base) {
	const { assertFfmpegSourceClearance } = await import("./ffmpeg-source-clearance.mjs");
	const ffmpeg = join(base, targets.ffmpeg);
	const ffprobe = join(base, targets.ffprobe);
	assertFfmpegSourceClearance({
		platform: process.platform,
		arch: process.arch,
		ffmpeg,
		ffprobe,
		sources: ffmpeg + ".sources",
	});
	for (const binary of [ffmpeg, ffprobe]) {
		const protocols = execFileSync(binary, ["-hide_banner", "-protocols"], {
			encoding: "utf8",
			windowsHide: true,
		});
		if (/^\s*(https?|tcp|udp|tls|srt|rtmp|ftp|rtp|sctp|srtp|ssh)\s*$/m.test(protocols))
			throw Error("本机版要求禁用媒体工具的网络协议。");
	}
}
if (action === "uninstall") await uninstallDesktop();
else if (action === "register") await registerDesktop();
else if (action === "install") {
	await installDesktop(folder, cli);
} else {
	process.env.RECORDLY_OUTPUT = output;
	process.env.RECORDLY_LOCAL_BUILD = "1";
	// The standalone recorder does not require a speech model or network access.
	process.env.WHISPER_RUNTIME_ALLOW_MISSING = "1";
	if (
		!existsSync("node_modules/vite/bin/vite.js") ||
		(win && !existsSync("node_modules/node-api-headers/include/node_api.h"))
	)
		deps();
	if (!existsSync("services/recordly-mcp/node_modules/@modelcontextprotocol/sdk"))
		deps("--prefix", "services/recordly-mcp");
	if (!existsSync("node_modules/electron/path.txt")) node("node_modules/electron/install.js");
	if (win) node("scripts/build-local-windows.mjs");
	else node("scripts/build-portal-cursor.mjs");
	try {
		await verifyTools("node_modules");
	} catch {
		npm("run", "build:ffmpeg-source");
		await verifyTools("node_modules");
	}
	node("services/recordly-mcp/build.mjs", ".tmp/recordly-mcp");
	npm("run", "typecheck");
	node("node_modules/vite/bin/vite.js", "build");
	npm("run", "normalize:electron-main-cjs");
	npm("run", "smoke:electron-main-cjs");
	node(
		"node_modules/electron-builder/cli.js",
		win ? "--win" : "--linux",
		"--x64",
		"--dir",
		"--config",
		"electron-builder.local.cjs",
		"--publish",
		"never",
	);
	for (const tool of Object.values(targets)) {
		const binary = join(folder, "resources/app.asar.unpacked/node_modules", tool);
		if (!readFileSync(binary).equals(readFileSync(join("node_modules", tool))))
			throw Error("打包后的媒体程序与核验版本不一致。");
	}
	if (
		win &&
		!readFileSync(".tmp/local-native/win32-x64/recordly-gui.node").equals(
			readFileSync(join(folder, "resources/recordly-gui.node")),
		)
	)
		throw Error("打包后的桌面启动模块与编译结果不一致。");
	console.log("Recordly 本机版构建完成", folder);
}
