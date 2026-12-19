import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	hasRequiredRecordingPermissions,
	requestMissingRecordingPermissions,
} from "./recordingPermissions";

describe("requestMissingRecordingPermissions", () => {
	let api: Record<string, ReturnType<typeof vi.fn>>;
	beforeEach(() => {
		api = {
			getPlatform: vi.fn().mockResolvedValue("darwin"),
			getScreenRecordingPermissionStatus: vi
				.fn()
				.mockResolvedValue({ success: true, status: "denied" }),
			getAccessibilityPermissionStatus: vi
				.fn()
				.mockResolvedValue({ success: true, trusted: false }),
			openScreenRecordingPreferences: vi.fn().mockResolvedValue({ success: true }),
			requestAccessibilityPermission: vi.fn().mockResolvedValue({ success: true }),
		};
		vi.stubGlobal("window", { electronAPI: api });
	});
	afterEach(() => vi.unstubAllGlobals());

	it("asks only for missing screen capture access", async () => {
		await requestMissingRecordingPermissions();
		expect(api.openScreenRecordingPreferences).toHaveBeenCalledOnce();
		expect(api.requestAccessibilityPermission).not.toHaveBeenCalled();
	});

	it("keeps recording available after an update without prompting for optional Accessibility", async () => {
		api.getScreenRecordingPermissionStatus.mockResolvedValue({
			success: true,
			status: "granted",
		});
		await requestMissingRecordingPermissions();
		expect(api.openScreenRecordingPreferences).not.toHaveBeenCalled();
		expect(await hasRequiredRecordingPermissions()).toBe(true);
		expect(api.getAccessibilityPermissionStatus).not.toHaveBeenCalled();
		expect(api.requestAccessibilityPermission).not.toHaveBeenCalled();
	});

	it.each([
		"denied",
		"unknown",
		"not-determined",
		"restricted",
	])("keeps capture blocked without screen permission (%s)", async (status) => {
		api.getScreenRecordingPermissionStatus.mockResolvedValue({ success: true, status });
		expect(await hasRequiredRecordingPermissions()).toBe(false);
	});

	it("reports when Screen Recording settings cannot open", async () => {
		api.openScreenRecordingPreferences.mockResolvedValue({
			success: false,
			error: "Settings unavailable",
		});
		await expect(requestMissingRecordingPermissions()).rejects.toThrow("Settings unavailable");
	});

	it("does nothing outside macOS", async () => {
		api.getPlatform.mockResolvedValue("win32");
		await requestMissingRecordingPermissions();
		expect(api.getScreenRecordingPermissionStatus).not.toHaveBeenCalled();
	});
});
