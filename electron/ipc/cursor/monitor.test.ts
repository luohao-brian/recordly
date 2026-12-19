import { beforeEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock("../paths/binaries", () => ({
	ensureNativeCursorMonitorBinary: vi.fn(),
	getCursorMonitorExePath: vi.fn(),
}));
vi.mock("./interaction", () => ({ recordCursorMouseDown: vi.fn(), recordCursorMouseUp: vi.fn() }));

import { currentCursorVisualType, setNativeCursorMonitorOutputBuffer } from "../state";
import { recordCursorMouseDown, recordCursorMouseUp } from "./interaction";
import { handleCursorMonitorStdout, stopNativeCursorMonitor } from "./monitor";

beforeEach(() => {
	vi.clearAllMocks();
	stopNativeCursorMonitor();
	setNativeCursorMonitorOutputBuffer("");
});

it("keeps exactly one pair per press when the native tap drops and recovers", () => {
	handleCursorMonitorStdout(Buffer.from("BUTTONS:0\nBUTT"));
	handleCursorMonitorStdout(Buffer.from("ONS:1\nINTERACTION:mousedown:1\nBUTTONS:1\n"));
	handleCursorMonitorStdout(Buffer.from("BUTTONS:0\nINTERACTION:mouseup:1\n"));
	handleCursorMonitorStdout(Buffer.from("BUTTONS:6\nBUTTONS:4\nBUTTONS:0\n"));
	expect(vi.mocked(recordCursorMouseDown).mock.calls).toEqual([[1], [2], [3]]);
	expect(vi.mocked(recordCursorMouseUp).mock.calls).toEqual([[1], [2], [3]]);
});

it("starts each recording from the current buttons without inventing a press", () => {
	handleCursorMonitorStdout(Buffer.from("BUTTONS:0\n"));
	stopNativeCursorMonitor();
	handleCursorMonitorStdout(Buffer.from("BUTTONS:1\nBUTTONS:8\nBUTTONS:1\n"));
	expect(recordCursorMouseDown).not.toHaveBeenCalled();
});

it("preserves left/right/middle button transitions across fragmented native output", () => {
	handleCursorMonitorStdout(Buffer.from("INTERACTION:mousedown:1\nINTERACTION:mouse"));
	handleCursorMonitorStdout(
		Buffer.from(
			"up:1\nINTERACTION:mousedown:2\nINTERACTION:mouseup:2\nINTERACTION:mousedown:3\nINTERACTION:mouseup:3\n",
		),
	);
	expect(vi.mocked(recordCursorMouseDown).mock.calls).toEqual([[1], [2], [3]]);
	expect(vi.mocked(recordCursorMouseUp).mock.calls).toEqual([[1], [2], [3]]);
});

it("retains compatibility with native helpers that omit button identity", () => {
	handleCursorMonitorStdout(Buffer.from("INTERACTION:mousedown\nINTERACTION:mouseup\n"));
	expect(recordCursorMouseDown).toHaveBeenCalledWith(1);
	expect(recordCursorMouseUp).toHaveBeenCalledWith(undefined);
});

it.each(["move", "resize-nwse", "resize-nesw"])("keeps native %s cursor state", (type) => {
	handleCursorMonitorStdout(Buffer.from(`STATE:${type}\nSTATE:unsupported\n`));
	expect(currentCursorVisualType).toBe(type);
});
