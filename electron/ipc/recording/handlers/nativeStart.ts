import { ipcMain } from "electron";
import { isTrustedRenderer } from "../../../trustedRenderer";
import { beginHudCaptureProtection } from "../../../windows";
import { bringSelectedWindowForward } from "../../register/sources";
import { type NativeMacRecordingOptions, type SelectedSource } from "../../types";
import {
	isLinuxPortalCaptureEnabled,
	LinuxPortalSelectionCancelled,
	startLinuxPortalCapture,
} from "../linuxPortal";
import { startX11Capture, X11WindowUnavailable } from "../linuxX11";
import { x11WindowTarget } from "../linuxX11Args";
import type { RecordingHandlerContext } from "./handlerContext";
import { startMacCapture } from "./startMacCapture";
import { startWindowsCapture } from "./startWindowsCapture";
export function registerNativeStart(context: RecordingHandlerContext) {
	const { recordingProcessGuard, ownerRecovery } = context;
	ipcMain.handle(
		"start-native-screen-recording",
		(
			event: Electron.IpcMainInvokeEvent,
			source: SelectedSource,
			options?: NativeMacRecordingOptions,
		) => {
			if (!isTrustedRenderer(event)) throw new Error("Untrusted recording caller");
			return ownerRecovery.start(event.sender, () =>
				startNativeCapture(event, source, options),
			);
		},
	);
	const startNativeCapture = recordingProcessGuard.wrap(
		async (
			event: Electron.IpcMainInvokeEvent,
			source: SelectedSource,
			options?: NativeMacRecordingOptions,
		) => {
			beginHudCaptureProtection();
			if (process.platform === "win32") {
				return await startWindowsCapture(context, source, options);
			}
			const visibleWindowBounds = source.id?.startsWith("window:")
				? await bringSelectedWindowForward(source)
				: null;
			if (process.platform === "linux" && isLinuxPortalCaptureEnabled()) {
				const capturesSystemAudio = options?.capturesSystemAudio;
				if (capturesSystemAudio !== undefined && typeof capturesSystemAudio !== "boolean") {
					return {
						success: false,
						message: "Invalid capturesSystemAudio option for Linux portal capture",
					};
				}
				const ownerSession = ownerRecovery.sessionToken;
				try {
					await startLinuxPortalCapture({
						systemAudio: capturesSystemAudio === true,
						...(options?.startLinuxCapturePaused === true ? { startPaused: true } : {}),
						trackProcess: (child) => recordingProcessGuard.track(child),
						onUnexpectedExit: () => {
							if (
								ownerRecovery.sessionToken === ownerSession &&
								!event.sender.isDestroyed()
							) {
								event.sender.send("recording-interrupted", {
									reason: "capture-failed",
									message:
										"Wayland screen capture was interrupted. Recordly will try to recover the recording.",
								});
							}
						},
					});
					return {
						success: true,
						microphoneFallbackRequired: Boolean(options?.capturesMicrophone),
					};
				} catch (error) {
					if (error instanceof LinuxPortalSelectionCancelled) {
						return { success: false, captureCancelled: true };
					}
					return {
						success: false,
						message: "Failed to start Linux portal capture",
						error: String(error),
					};
				}
			}
			if (process.platform === "linux") {
				if (
					!x11WindowTarget(source.id, process.env) ||
					options?.capturesSystemAudio ||
					source.area
				) {
					return { success: false, message: "X11 window capture unavailable" };
				}
				const ownerSession = ownerRecovery.sessionToken;
				try {
					const startedAtMs = await startX11Capture(
						source,
						recordingProcessGuard,
						() => {
							if (
								ownerRecovery.sessionToken === ownerSession &&
								!event.sender.isDestroyed()
							) {
								event.sender.send("recording-interrupted", {
									reason: "capture-failed",
									message:
										"X11 window capture was interrupted. Recordly will try to recover the recording.",
								});
							}
						},
						() => {
							if (ownerRecovery.sessionToken === ownerSession)
								ownerRecovery.captureExited();
						},
					);
					return {
						success: true,
						startedAtMs,
						microphoneFallbackRequired: Boolean(options?.capturesMicrophone),
					};
				} catch (error) {
					return {
						success: false,
						windowUnavailable: error instanceof X11WindowUnavailable,
						error: String(error),
					};
				}
			}
			return await startMacCapture(context, source, options, visibleWindowBounds);
		},
	);
}
