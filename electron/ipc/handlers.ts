import type { RecordingEditorOptions } from "../recordingEditorNavigation";
import { cancelPendingEditorHide } from "../windows";
import { BrowserWindow, ipcMain } from "electron";
import { registerAssetHandlers } from "./register/assets";
import { registerCaptionHandlers } from "./register/captions";
import { registerCapturePickerHandlers } from "./register/capturePicker";
import { registerClipboardHandlers } from "./register/clipboard";
import { registerExportHandlers } from "./register/export";
import { registerExportDiagnosticHandlers } from "./register/exportDiagnostics";
import { registerGifOptimizationHandlers } from "./register/gifOptimization";
import { registerPermissionHandlers } from "./register/permissions";
import { registerPreviewProxyHandlers } from "./register/previewProxy";
import { registerProjectHandlers } from "./register/project";
import { registerRecordingHandlers } from "./register/recording";
import { registerSettingsHandlers } from "./register/settings";
import { registerSourceHandlers } from "./register/sources";
import { registerVisionMaskHandlers } from "./register/visionMasks";
import {
	selectedSource,
	setNativeScreenRecordingActive,
	setWindowsCapturePaused,
	setWindowsCaptureProcess,
	setWindowsCaptureStopRequested,
	setWindowsCaptureTargetPath,
	setWindowsMicAudioPath,
	setWindowsNativeCaptureActive,
	setWindowsOrphanedMicAudioPath,
	setWindowsPendingVideoPath,
	setWindowsSystemAudioPath,
	windowsCaptureProcess,
} from "./state";

export { cleanupAllExportStreams } from "./export/exportStream";
export { cleanupNativeVideoExportSessions } from "./export/native-video";
export { killLinuxPortalCaptureProcess } from "./recording/linuxPortal";
export { killX11Capture } from "./recording/linuxX11";

/** Returns the currently selected source ID for setDisplayMediaRequestHandler */
export function getSelectedSourceId(): string | null {
	return (selectedSource?.id as string | null) ?? null;
}

export function killWindowsCaptureProcess() {
	if (windowsCaptureProcess) {
		try {
			windowsCaptureProcess.kill();
		} catch {
			/* ignore */
		}
		setWindowsCaptureProcess(null);
		setWindowsCaptureTargetPath(null);
		setWindowsNativeCaptureActive(false);
		setNativeScreenRecordingActive(false);
		setWindowsCaptureStopRequested(false);
		setWindowsCapturePaused(false);
		setWindowsSystemAudioPath(null);
		setWindowsMicAudioPath(null);
		setWindowsOrphanedMicAudioPath(null);
		setWindowsPendingVideoPath(null);
	}
}

export function registerIpcHandlers(
	createEditorWindow: () => void,
	createSourceSelectorWindow: () => BrowserWindow,
	recordingEditor: RecordingEditorOptions,
	getSourceSelectorWindow: () => BrowserWindow | null,
	onRecordingStateChange?: (recording: boolean, sourceName: string) => void,
	_authFlowStorageHooks?: import("../authStorage").AuthFlowStorageHooks,
) {
	const { pickSourceList } = registerSourceHandlers({
		createEditorWindow,
		recordingEditor,
		createSourceSelectorWindow,
		getSourceSelectorWindow,
	});
	registerCapturePickerHandlers({ pickSourceList });
	registerRecordingHandlers(onRecordingStateChange);
	registerVisionMaskHandlers();
	registerPermissionHandlers();
	registerClipboardHandlers();
	ipcMain.handle("announcements:get", () => null);
	registerAssetHandlers();
	registerExportHandlers();
	registerGifOptimizationHandlers();
	registerExportDiagnosticHandlers();
	registerCaptionHandlers(cancelPendingEditorHide);

	registerPreviewProxyHandlers();
	registerProjectHandlers(cancelPendingEditorHide);
	registerSettingsHandlers();
}
