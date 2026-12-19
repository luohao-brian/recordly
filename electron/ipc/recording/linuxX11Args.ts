import { isLikelyLinuxWaylandSession } from "../register/sourceMapping";

// FFmpeg interprets XCB_NONE (0) as the whole root drawable. Never coerce malformed
// or out-of-range window handles to zero, or open a TCP display supplied by a client.
export function x11WindowTarget(id: string | undefined, env: NodeJS.ProcessEnv) {
	const match = /^window:([1-9]\d{0,9}):0$/.exec(id ?? "");
	const display = env.DISPLAY;
	if (
		!match ||
		Number(match[1]) > 0x7fffffff ||
		!display ||
		!/^:\d+(?:\.\d+)?$/.test(display) ||
		isLikelyLinuxWaylandSession(env) ||
		env.RECORDLY_X11_CAPTURE === "0"
	)
		return null;
	return { windowId: match[1], display };
}

export function x11WindowArgs(id: string, output: string, env: NodeJS.ProcessEnv = process.env) {
	const target = x11WindowTarget(id, env);
	if (!target) throw new Error("Expected a local X11 window");
	return [
		"-hide_banner",
		"-loglevel",
		"info",
		"-nostats",
		"-stats_period",
		"0.05",
		"-progress",
		"pipe:1",
		"-n",
		"-f",
		"x11grab",
		"-window_id",
		target.windowId,
		"-draw_mouse",
		"0",
		"-framerate",
		"60",
		"-probesize",
		"32",
		"-i",
		target.display,
		"-an",
		// Keep native pixels (including odd-sized windows) and real capture timestamps.
		"-vf",
		"pad=ceil(iw/2)*2:ceil(ih/2)*2,scale=in_range=full:out_range=tv:out_color_matrix=bt709",
		"-fps_mode",
		"vfr",
		"-c:v",
		"libx264",
		"-preset",
		"ultrafast",
		"-tune",
		"zerolatency",
		"-threads",
		"4",
		"-g",
		"120",
		"-crf",
		"16",
		"-pix_fmt",
		"yuv420p",
		"-colorspace",
		"bt709",
		"-color_primaries",
		"bt709",
		"-color_trc",
		"bt709",
		"-color_range",
		"tv",
		// 16.667 ms rounded to 17 ms misses the 60 Hz presentation deadline.
		// Keep each capture tick exactly representable, including after pause / resume.
		"-video_track_timescale",
		"60000",
		"-movflags",
		"+frag_keyframe+empty_moov+default_base_moof",
		output,
	];
}
