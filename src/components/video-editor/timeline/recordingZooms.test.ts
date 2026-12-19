import { expect, it } from "vitest";
import { applyAutomaticZooms } from "../hooks/useAutoApplyZooms";
import { DEFAULT_MOTION_PRESET } from "../projectPersistenceUtils";
import type { CursorTelemetryPoint, ZoomRegion } from "../types";
import { recordingZooms, suggestedZoomRegion } from "./recordingZooms";

const totalMs = 16_000;
const points: CursorTelemetryPoint[] = [0.2, 0.5, 0.8].flatMap((cx, i) => {
	const timeMs = 2500 + i * 5000;
	const focus = { cx, cy: 0.45 + i * 0.05 };
	return [
		{ timeMs: timeMs - 100, ...focus, interactionType: "move" },
		{ timeMs, ...focus, interactionType: "click" },
		{ timeMs: timeMs + 45, ...focus, interactionType: "mouseup" },
	] as CursorTelemetryPoint[];
});

it("saves the same click regions in a window take as in the desktop editor", () => {
	const regions: ZoomRegion[] = [];
	const sourcePath = "window.mp4";
	const take = recordingZooms(points, totalMs);
	const fresh = {
		enabled: true,
		sourcePath,
		ready: true,
		isSavedProject: false,
		totalMs,
		clipRegions: [{ id: "clip-1", startMs: 0, endMs: totalMs, speed: 1 }],
		zoomRegions: [],
		cursorTelemetry: points,
		cursorTelemetrySourcePath: sourcePath,
		recordingZoomMarkers: [],
		motion: DEFAULT_MOTION_PRESET,
	};
	applyAutomaticZooms({
		...fresh,
		onZoomSuggested(span, focus, mode) {
			regions.push(
				suggestedZoomRegion(`zoom-${regions.length + 1}`, { ...span, focus }, mode),
			);
		},
	});
	expect(take).toEqual(regions);
	expect(take.map((r) => r.focus.cx)).toEqual([0.2, 0.5, 0.8]);
	for (const [i, region] of take.entries()) {
		expect(region).toMatchObject({ mode: "auto", depth: 3, focusSpace: "source" });
		expect(region.startMs).toBeLessThan(points[3 * i + 1].timeMs);
		expect(region.endMs).toBeGreaterThan(points[3 * i + 1].timeMs);
	}
});

it("ignores movement alone and preserves manually selected region mode", () => {
	expect(
		recordingZooms(
			points.filter((p) => p.interactionType === "move"),
			totalMs,
		),
	).toEqual([]);
	const focus = { cx: 0.4, cy: 0.6 };
	expect(
		suggestedZoomRegion("marker", { start: 120.4, end: 2100.7, focus }, "manual"),
	).toMatchObject({ id: "marker", startMs: 120, endMs: 2101, focus, mode: "manual" });
});
