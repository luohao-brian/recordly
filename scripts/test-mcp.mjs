// Exercise the same media stack as the local package, even on a host with
// no system ffmpeg or an older build without fd: support.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ffmpeg = resolve(
	"node_modules/ffmpeg-static",
	process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
);
if (!process.env.RECORDLY_FFMPEG && existsSync(ffmpeg)) process.env.RECORDLY_FFMPEG = ffmpeg;
const result = spawnSync(
	process.execPath,
	[
		process.env.npm_execpath,
		"--prefix",
		"services/recordly-mcp",
		"test",
		...process.argv.slice(2),
	],
	{
		stdio: "inherit",
		windowsHide: true,
	},
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
