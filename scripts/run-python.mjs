// python3.exe may be the Microsoft Store alias even with Python installed.
import { spawnSync } from "node:child_process";

const candidates =
	process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]] : [["python3"]];
for (const [exe, ...args] of candidates) {
	const probe = spawnSync(
		exe,
		[...args, "-c", "import sys; sys.exit(sys.version_info < (3, 10))"],
		{ stdio: "ignore", windowsHide: true },
	);
	if (probe.status !== 0) continue;
	const result = spawnSync(exe, [...args, "-B", ...process.argv.slice(2)], { stdio: "inherit" });
	if (result.error) throw result.error;
	process.exit(result.status ?? 1);
}
throw new Error("需要 Python 3.10 或更新版本。");
