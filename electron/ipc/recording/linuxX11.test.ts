import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	isX11CaptureActive,
	seedX11Cursor,
	setX11CapturePaused,
	startX11Capture,
	stopX11Capture,
	X11WindowUnavailable,
} from "./linuxX11";
import { RecordingProcessGuard } from "./processGuard";

const mocks = vi.hoisted(() => ({
	source: { id: "window:42:0", name: "Example" },
	spawn: vi.fn(),
	exec: vi.fn(),
	getSources: vi.fn(),
	bounds: vi.fn(),
	dir: vi.fn(),
	duration: vi.fn(),
	save: vi.fn(),
	pause: vi.fn(),
	resume: vi.fn(),
	seed: vi.fn(),
	closed: vi.fn(),
	interrupted: vi.fn(),
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn, execFile: mocks.exec }));
vi.mock("electron", () => ({ desktopCapturer: { getSources: mocks.getSources } }));
vi.mock("../state", () => ({
	selectedSource: mocks.source,
	isCursorCaptureActive: true,
	linuxCursorScreenPoint: null,
	setLinuxCursorScreenPoint: mocks.seed,
}));
vi.mock("../cursor/bounds", () => ({ resolveLinuxWindowBounds: mocks.bounds }));
vi.mock("../cursor/telemetry", () => ({
	pauseCursorCaptureAtBoundary: mocks.pause,
	resumeCursorCapture: mocks.resume,
	isCursorCapturePaused: () => false,
}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: async () => "encoder" }));
vi.mock("../utils", () => ({ getRecordingsDir: mocks.dir }));
vi.mock("./diagnostics", () => ({ probeVideoStreamDuration: mocks.duration }));
vi.mock("./mac", () => ({ finalizeStoredVideo: mocks.save }));

class FakeEncoder extends EventEmitter {
	stdin = new PassThrough();
	stdout = new PassThrough();
	stderr = new PassThrough();
	constructor() {
		super();
		this.stdin.once("data", () => queueMicrotask(() => this.emit("close", 0)));
	}
	kill() {
		this.emit("close", 1);
	}
}
describe("X11 recording lifetime", () => {
	let root: string;
	let guard: RecordingProcessGuard;
	const start = () =>
		guard.wrap(async () =>
			startX11Capture(mocks.source, guard, mocks.interrupted, mocks.closed),
		)();
	let children: FakeEncoder[];
	let files: string[];
	let manifest: string;
	let origin: number;
	beforeEach(async () => {
		vi.resetAllMocks();
		vi.stubEnv("DISPLAY", ":1");
		vi.stubEnv("XDG_SESSION_TYPE", "x11");
		vi.stubEnv("RECORDLY_X11_CAPTURE", "1");
		root = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-x11-test-"));
		guard = new RecordingProcessGuard();
		children = [];
		files = [];
		manifest = "";
		mocks.duration.mockResolvedValue({ durationSeconds: 1.083333 });
		mocks.dir.mockResolvedValue(root);
		mocks.getSources.mockResolvedValue([mocks.source]);
		mocks.bounds.mockResolvedValue({ width: 501, height: 301 });
		mocks.spawn.mockImplementation((_binary, args: string[]) => {
			const child = new FakeEncoder();
			children.push(child);
			files.push(args.at(-1) as string);
			origin = Date.now();
			queueMicrotask(() => {
				child.stderr.write(
					"Duration: N/A, start: " + (origin / 1000).toFixed(6) + ", bitrate: 123\n",
				);
				child.stdout.write("frame=2\nout_time_");
				child.stdout.write("us=33000\nprogress=continue\n");
			});
			return child;
		});
		mocks.exec.mockImplementation((bin, args: string[], _options, done) => {
			if (bin === "encoder") manifest = readFileSync(args[args.indexOf("-i") + 1], "utf8");
			done(null, { stdout: "X=201\nY=304\n" });
		});
		mocks.save.mockImplementation(async (file) => ({ success: true, path: file }));
	});
	afterEach(async () => {
		if (isX11CaptureActive()) await stopX11Capture();
		vi.unstubAllEnvs();
		await fs.rm(root, { recursive: true, force: true });
	});
	it("revalidates the selected drawable before launch", async () => {
		mocks.getSources.mockResolvedValue([{ id: "window:43:0", name: "Example" }]);
		await expect(start()).rejects.toThrow(X11WindowUnavailable);
		expect(mocks.spawn).not.toHaveBeenCalled();
	});
	it("rejects an encoder which exits before the first frame, then permits retry", async () => {
		mocks.spawn.mockImplementationOnce(() => {
			const child = new FakeEncoder();
			queueMicrotask(() => child.emit("close", 1));
			return child;
		});
		await expect(start()).rejects.toThrow("No frames");
		expect(isX11CaptureActive()).toBe(false);
		expect(mocks.interrupted).not.toHaveBeenCalled();
		expect(await start()).toBe(origin);
	});
	it("keeps one clock and one recording across pause / resume, then publishes a validated MP4", async () => {
		expect(await start()).toBe(origin);
		await seedX11Cursor();
		expect(mocks.seed).toHaveBeenCalledWith({ x: 201, y: 304, space: "x11-root", updatedAt: expect.any(Number) });
		expect(await setX11CapturePaused(true)).toEqual({ success: true });
		await setX11CapturePaused(true);
		expect(mocks.pause).toHaveBeenCalledOnce();
		expect(mocks.pause).toHaveBeenCalledWith(origin + 1083);
		expect(await start()).toMatchObject({ success: false });
		mocks.bounds.mockResolvedValueOnce({ width: 601, height: 401 });
		expect(await setX11CapturePaused(false)).toMatchObject({ success: false });
		expect(mocks.spawn).toHaveBeenCalledOnce();
		expect(await setX11CapturePaused(false)).toEqual({ success: true });
		expect(mocks.resume).toHaveBeenCalledWith(origin);
		expect(mocks.getSources).toHaveBeenCalledTimes(3);
		expect(await stopX11Capture()).toMatchObject({
			success: true,
			path: expect.stringMatching(/\.mp4$/),
		});
		expect(manifest).toEqual("file part-0.mp4\nfile part-1.mp4\n");
		expect(mocks.exec).toHaveBeenCalledWith(
			"encoder",
			expect.arrayContaining(["-safe", "1", "copy"]),
			expect.anything(),
			expect.any(Function),
		);
		expect(mocks.interrupted).not.toHaveBeenCalled();
		expect(mocks.closed).toHaveBeenCalledOnce();
		expect(await fs.readdir(root)).toEqual([]);
	});
	it("stops a paused take without reopening the window", async () => {
		await start();
		await setX11CapturePaused(true);
		expect(await stopX11Capture()).toMatchObject({ success: true });
		expect(mocks.spawn).toHaveBeenCalledOnce();
		expect(manifest).toBe("file part-0.mp4\n");
	});
	it("signals an unexpected close once and retains recoverable segments on mux failure", async () => {
		await start();
		await fs.writeFile(files[0], "partial");
		children[0].emit("close", 1);
		mocks.exec.mockImplementationOnce((_bin, _args, _options, done) =>
			done(new Error("mux failed")),
		);
		expect(await stopX11Capture()).toMatchObject({ success: false });
		expect(await fs.readFile(files[0], "utf8")).toBe("partial");
		expect(mocks.save).not.toHaveBeenCalled();
		expect(mocks.interrupted).toHaveBeenCalledOnce();
		expect(mocks.closed).toHaveBeenCalledOnce();
		expect(await start()).toBe(origin);
	});
});
