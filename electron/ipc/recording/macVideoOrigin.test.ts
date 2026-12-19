import { expect, it } from "vitest";
import { macVideoOrigin } from "./macVideoOrigin";

it("anchors the Mac cursor to accepted video rather than late renderer readiness", () => {
	const output = "VIDEO_ORIGIN_MS:100000\nRecording started\n";
	expect(macVideoOrigin(output, 100317)).toBe(100000);
	expect(
		macVideoOrigin(
			output + "Recording paused\nVIDEO_ORIGIN_MS:103000\nRecording resumed\n",
			103320,
		),
	).toBe(103000);
});

it("does not replace the fallback clock with incomplete, future, or stale origins", () => {
	for (const output of [
		"Recording started\n",
		"VIDEO_ORIGIN_MS:99700",
		"VIDEO_ORIGIN_MS:100001\n",
		"VIDEO_ORIGIN_MS:12000\n",
	]) {
		expect(macVideoOrigin(output, 100000)).toBeUndefined();
	}
});
