import { describe, expect, it } from "vitest";
import { x11WindowArgs, x11WindowTarget } from "./linuxX11Args";

const x11 = { DISPLAY: ":9.1", XDG_SESSION_TYPE: "x11" };

describe("local X11 window capture", () => {
	it("selects a drawable without embedding the pointer or resampling the output", () => {
		const args = x11WindowArgs("window:123:0", "clip.mp4", x11);
		const option = (flag: string) => args[args.indexOf(flag) + 1];
		expect(option("-f")).toBe("x11grab");
		expect(option("-window_id")).toBe("123");
		expect(option("-draw_mouse")).toBe("0");
		expect(option("-i")).toBe(":9.1");
		expect(option("-framerate")).toBe("60");
		expect(option("-video_track_timescale")).toBe("60000");
		expect(option("-movflags")).toContain("frag_keyframe");
		expect(option("-fps_mode")).toBe("vfr");
		expect(option("-vf")).toContain("pad=ceil(iw/2)*2:ceil(ih/2)*2");
		expect(args).not.toContain("-r");
		expect(args).not.toContain("-video_size");
	});
	it.each([
		undefined,
		"",
		"window:0:0",
		"window:123",
		"window:+3:0",
		"window:4294967296:0",
		"window:3:1",
		"window:1.5:0",
		"screen:1:0",
		"area:1",
		"window:11:0+40,40",
	])("rejects %s instead of capturing the root window", (id) => {
		expect(x11WindowTarget(id, x11)).toBeNull();
	});
	it.each([
		{},
		{ DISPLAY: "host:0" },
		{ DISPLAY: ":0+1,2" },
		{ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-1" },
		{ ...x11, XDG_SESSION_TYPE: "wayland" },
		{ ...x11, RECORDLY_X11_CAPTURE: "0" },
	])("does not access other displays or disabled backends (%j)", (env) => {
		expect(() => x11WindowArgs("window:1234:0", "clip.mp4", env)).toThrow(/local X11/);
	});
});
