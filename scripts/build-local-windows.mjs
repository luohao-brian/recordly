// Build the local Windows recorder from this checkout. Upstream executables and
// provenance files are immutable inputs to setup/sync, never build destinations.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import headers from "node-api-headers";
import {
	assertNativeHelperManifest,
	updateNativeHelperManifest,
} from "./native-helper-manifest.mjs";

if (process.platform !== "win32" || process.arch !== "x64") throw Error("Windows x64 required");
const projectRoot = process.cwd();
const folder = resolve(".tmp/local-native/win32-x64");
const objects = resolve(".tmp/local-objects/win32-x64");
mkdirSync(folder, { recursive: true });
mkdirSync(objects, { recursive: true });

function compile(exe, sources, libraries = [], cxx = true) {
	execFileSync(
		"cl.exe",
		[
			"/nologo",
			"/W3",
			"/utf-8",
			"/O2",
			"/MT",
			...(cxx
				? ["/std:c++17", "/EHsc", "/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS"]
				: []),
			...sources,
			"/Fe:" + exe,
			"/link",
			"/MACHINE:X64",
			"/INCREMENTAL:NO",
			...libraries.map((name) => name + ".lib"),
		],
		{ cwd: objects, stdio: "inherit", windowsHide: true },
	);
}
compile(resolve(".tmp/recordly-launcher.exe"), [resolve("scripts/recordly-windows.c")], [], false);
compile(
	join(folder, "recordly-gui.node"),
	["/LD", "/I" + headers.include_dir, resolve("electron/native/windows-gui/console.c")],
	[],
	false,
);
if (process.argv[2] === "--gui-only") process.exit(0);
const nativeTest = join(objects, "wgc-window-region-test.exe");
compile(nativeTest, [resolve("electron/native/wgc-capture/tests/window_region_test.cpp")]);
execFileSync(nativeTest, [], { stdio: "inherit", windowsHide: true });

for (const [helperId, source, libs] of [
	[
		"wgc-capture",
		"wgc-capture",
		"windowsapp d3d11 dxgi mfplat mfreadwrite mf mfuuid ole32 shcore dwmapi",
	],
	["cursor-monitor", "cursor-monitor", "user32 dwmapi"],
	[
		"recordly-gpu-export",
		"gpu-export-probe",
		"d3d11 d3dcompiler dxgi mfplat mfreadwrite mf mfuuid ole32 windowscodecs",
	],
]) {
	const sourceDir = resolve("electron/native", source);
	const src = join(sourceDir, "src");
	const sources = readdirSync(src)
		.filter((name) => name.endsWith(".cpp"))
		.sort()
		.map((name) => join(src, name));
	const binaryName = helperId + ".exe";
	const binaryPath = join(folder, binaryName);
	compile(binaryPath, sources, [
		"user32",
		"gdi32",
		"advapi32",
		"shell32",
		"oleaut32",
		"uuid",
		...libs.split(" "),
	]);
	const spec = { projectRoot, helperId, sourceDir, binaryPath, binaryName, manifestDir: folder };
	updateNativeHelperManifest(spec);
	assertNativeHelperManifest(spec);
	console.log("Verified native helper", helperId);
}
