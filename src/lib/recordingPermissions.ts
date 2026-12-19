// Recording requires screen consent. Accessibility improves cursor recognition
// but is optional: the macOS recorder can sample pointer and button state.
export async function hasRequiredRecordingPermissions(): Promise<boolean> {
	const api = window.electronAPI;
	if ((await api.getPlatform()) !== "darwin") return true;
	const screen = await api.getScreenRecordingPermissionStatus();
	return screen.success && screen.status === "granted";
}

export async function requestMissingRecordingPermissions(): Promise<void> {
	if (await hasRequiredRecordingPermissions()) return;
	const result = await window.electronAPI.openScreenRecordingPreferences();
	if (!result.success) throw new Error(result.error ?? "Could not open System Settings.");
}
