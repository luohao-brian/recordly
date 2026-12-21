import { windowsNativeCaptureActive } from "../../state";
import { isLinuxPortalCaptureActive, stopLinuxPortalCapture } from "../linuxPortal";
import { isX11CaptureActive, stopX11Capture } from "../linuxX11";
import { stopMacCapture } from "./stopMacCapture";
import { stopWindowsCapture } from "./stopWindowsCapture";

export async function stopNativeCapture(mode: "initial" | "supplemental" = "initial") {
	const start = Date.now();
	console.log("[PERF:MAIN] Handler: stop-native-screen-recording: STARTED");
	try {
		if (process.platform === "win32" && windowsNativeCaptureActive)
			return await stopWindowsCapture();
		if (process.platform === "linux" && isX11CaptureActive()) return await stopX11Capture();
		if (process.platform === "linux" && isLinuxPortalCaptureActive()) {
			try {
				return await stopLinuxPortalCapture(mode);
			} catch (error) {
				return {
					success: false,
					message: "Failed to stop Linux portal capture",
					error: String(error),
				};
			}
		}
		return await stopMacCapture();
	} finally {
		console.log(
			`[PERF:MAIN] Handler: stop-native-screen-recording: COMPLETED in ${Date.now() - start}ms`,
		);
	}
}
