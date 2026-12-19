import { afterEach, describe, expect, it, vi } from "vitest";
import { useRecorderCaptureSetup } from "./useRecorderCaptureSetup";

vi.mock("react", async (load) => ({
	...(await load<typeof import("react")>()),
	useCallback: (fn: unknown) => fn,
}));
vi.mock("@/components/ui/toast", () => ({ toast: {} }));
vi.mock("@/i18n/runtime", () => ({ translate: (_key: string, fallback: string) => fallback }));

describe("Linux capture selection", () => {
	afterEach(() => vi.unstubAllGlobals());
	it.each([
		["window:42:0", false, true, true],
		["window:42:0", false, false, false],
		["window:42:0", true, true, false],
		["screen:2:0", false, true, false],
		["screen:linux-portal", true, false, false],
	])("routes %s with portal=%s, X11=%s to the selected backend", async (id, available, x11Window, expected) => {
		vi.stubGlobal("window", {
			electronAPI: {
				getPlatform: async () => "linux",
				getSelectedSource: async () => ({
					id,
					name: "Test",
					sourceType: id.startsWith("window:") ? "window" : "screen",
				}),
				isNativeLinuxPortalCaptureAvailable: async () => ({ available, x11Window }),
			},
		});
		const hidden = { current: true };
		const { prepareRecordingStart } = useRecorderCaptureSetup({
			pendingNativeCleanupPath: { current: null },
			preparePermissions: async () => true,
			prepareWebcamRecorder: async () => undefined,
			resetRecordingClock: vi.fn(),
			hideEditorOverlayCursorByDefault: hidden,
			captureSourceKind: { current: "screen" },
			recordingSessionTimestamp: { current: 0 },
		} as unknown as Parameters<typeof useRecorderCaptureSetup>[0]);
		expect(await prepareRecordingStart()).toMatchObject({
			useNativeLinuxX11Capture: expected,
			useNativeLinuxPortalCapture: available,
		});
		expect(hidden.current).toBe(false);
	});
});
