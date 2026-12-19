const path = require("node:path");
const fs = require("node:fs");
const config = require("json5").parse(
	fs.readFileSync(path.join(__dirname, "electron-builder.json5"), "utf8"),
);
const mac = process.platform === "darwin";
const win = process.platform === "win32";
const platformDir = `${process.platform}-${process.arch}`;
const output =
	process.env.RECORDLY_OUTPUT ||
	(mac
		? path.join(require("node:os").homedir(), "Library/Caches/RecordlyDesktop/local-build")
		: path.resolve(".tmp/local-build"));
module.exports = {
	...config,
	appId: "local.recordly.desktop",
	productName: "Recordly",
	extraMetadata: {
		name: "recordly",
		productName: "Recordly",
		version: "2.0.0",
		description: "本机录制、剪辑与演示导出",
	},
	protocols: [],
	npmRebuild: false,
	buildDependenciesFromSource: false,
	directories: { output },
	...(!mac && { electronDist: path.resolve("node_modules/electron/dist") }),
	win: { ...config.win, signAndEditExecutable: false },
	linux: { ...config.linux, executableName: "recordly" },
	files: [
		...config.files.filter(
			(f) =>
				f !== "electron/native/bin" && f !== "!node_modules/ffmpeg-static/ffmpeg.ffprobe",
		),
		...(win ? [] : ["!node_modules/ffprobe-static/**"]),
		"!node_modules/electron-updater/**",
		"!node_modules/@supabase/**",
	],
	extraResources: [
		...config.extraResources,
		...(win
			? [{ from: ".tmp/local-native/win32-x64/recordly-gui.node", to: "recordly-gui.node" }]
			: []),
		{ from: "docs/licenses/clipy", to: "licenses/clipy" },
		...(mac
			? [
					{
						from: "electron/native/bin/darwin-arm64",
						to: "app.asar.unpacked/electron/native/bin/darwin-arm64",
						filter: ["whisper-cli", "whisper-runtime.json"],
					},
					{
						from: ".tmp/local-native/darwin-arm64",
						to: "app.asar.unpacked/electron/native/bin/darwin-arm64",
						filter: ["recordly-*", "!*.node"],
					},
				]
			: [
					{
						from: (win ? ".tmp/local-native/" : "electron/native/bin/") + platformDir,
						to: "app.asar.unpacked/electron/native/bin/" + platformDir,
						filter: win
							? [
									"wgc-capture.exe",
									"cursor-monitor.exe",
									"recordly-gpu-export.exe",
									"helpers-manifest.json",
								]
							: ["recordly-portal-cursor"],
					},
				]),
		{ from: "LICENSE.md", to: "licenses/AGPL-3.0.md" },
		{ from: "THIRD_PARTY_NOTICES.md", to: "licenses/upstream.md" },
	],
	mac: {
		...config.mac,

		icon: "icons/icons/mac/icon.icns",
		identity: null,
		target: ["dir"],
		extendInfo: {
			...config.mac.extendInfo,
			CFBundleDevelopmentRegion: "zh_CN",
			NSCameraUsageDescription: "仅在开启摄像头时录制画面。",
			NSMicrophoneUsageDescription: "仅在开启麦克风时录制旁白。",
			NSAudioCaptureUsageDescription: "仅在启用系统音频时录制应用声音。",
			NSScreenCaptureUsageDescription: "录制你选择的屏幕、区域或窗口。",
			NSCameraUseContinuityCameraDeviceType: true,
		},
	},
};
