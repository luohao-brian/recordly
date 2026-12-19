import { DEFAULT_MOTION_PRESET } from "../projectPersistenceUtils";
import {
	clampFocusToDepth,
	type CursorTelemetryPoint,
	DEFAULT_AUTO_ZOOM_DEPTH,
	DEFAULT_ZOOM_DEPTH,
	type ZoomMode,
	type ZoomRegion,
} from "../types";
import { buildInteractionZoomSuggestions, type SuggestedZoomRegion } from "./zoomSuggestionUtils";

export function suggestedZoomRegion(
	id: string,
	{ start, end, focus }: SuggestedZoomRegion,
	mode: ZoomMode = "auto",
): ZoomRegion {
	const depth = mode === "manual" ? DEFAULT_ZOOM_DEPTH : DEFAULT_AUTO_ZOOM_DEPTH;
	return {
		id,
		startMs: Math.round(start),
		endMs: Math.round(end),
		depth,
		focus: clampFocusToDepth(focus, depth),
		focusSpace: "source",
		mode,
	};
}

// The standalone window helper saves an unedited, single-clip project before
// the editor sees it. Saved projects deliberately skip automatic suggestions.
export function recordingZooms(cursorTelemetry: CursorTelemetryPoint[], totalMs: number) {
	const { suggestions } = buildInteractionZoomSuggestions({
		cursorTelemetry,
		totalMs,
		clipRegions: [{ id: "clip-1", startMs: 0, endMs: totalMs, speed: 1, muted: false }],
		motion: DEFAULT_MOTION_PRESET,
	});
	return suggestions.map((suggestion, i) => suggestedZoomRegion(`zoom-${i + 1}`, suggestion));
}
