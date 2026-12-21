import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { desktopCapturer } from "electron";
import { resolveLinuxWindowBounds } from "../cursor/bounds";
import {
	isCursorCapturePaused,
	pauseCursorCaptureAtBoundary,
	resumeCursorCapture,
} from "../cursor/telemetry";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import {
	isCursorCaptureActive,
	linuxCursorScreenPoint,
	selectedSource,
	setLinuxCursorScreenPoint,
} from "../state";
import type { SelectedSource } from "../types";
import { getRecordingsDir } from "../utils";
import { probeVideoStreamDuration } from "./diagnostics";
import { x11WindowArgs, x11WindowTarget } from "./linuxX11Args";
import { finalizeStoredVideo } from "./mac";
import { attachNativeCaptureStdinLifecycle } from "./nativeCaptureCommand";
import type { RecordingProcessGuard } from "./processGuard";

const exec = promisify(execFile);

export class X11WindowUnavailable extends Error {}

async function verifyWindow(source: SelectedSource) {
	if (selectedSource?.id !== source.id || !x11WindowTarget(source.id, process.env)) {
		throw new X11WindowUnavailable("The selected window has changed.");
	}
	// DesktopCapturer is used only for identity. The root drawable is not a selectable window.
	const windows = await desktopCapturer.getSources({
		types: ["window"],
		thumbnailSize: { width: 0, height: 0 },
	});
	if (!windows.some((w) => w.id === source.id))
		throw new X11WindowUnavailable("The window was closed.");
	const bounds = await resolveLinuxWindowBounds(source);
	if (!bounds) throw new Error("Window geometry unavailable");
	return [bounds.width, bounds.height].join("x");
}

function recordSegment(
	binary: string,
	id: string,
	file: string,
	guard: RecordingProcessGuard,
	interrupted: () => void,
) {
	const launchedAt = Date.now();
	const child = guard.track(spawn(binary, x11WindowArgs(id, file), { stdio: "pipe" }));
	attachNativeCaptureStdinLifecycle(child);
	let expected = false;
	let started = false;
	let firstFrameAt: number | undefined;
	let inputHeader = "";
	let error = "";
	child.stderr.on("data", (data) => {
		if (started || firstFrameAt !== undefined) return;
		inputHeader = (inputHeader + data).slice(-1024);
		// The XCB demuxer timestamps its first packet in Unix time. The first
		// encoder progress notification may arrive several frames later.
		const timestamp = /Duration: N\/A, start: (\d+\.\d+),/.exec(inputHeader);
		if (timestamp) {
			const ms = Math.round(Number(timestamp[1]) * 1000);
			if (ms >= launchedAt && ms <= Date.now()) firstFrameAt = ms;
		}
	});
	child.on("error", (e) => {
		error = e.message;
	});
	const closed = new Promise<number | null>((resolve) =>
		child.once("close", (code) => {
			resolve(code);
			if (started && !expected) interrupted();
		}),
	);
	// A live PID alone does not mean the source opened or produced a frame.
	const ready = new Promise<number>((resolve, reject) => {
		let progress = "";
		const timeout = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error("Timed out waiting for the first X11 frame"));
		}, 8000);
		child.stdout.on("data", (data) => {
			if (started) return;
			progress = (progress + data).slice(-4096);
			const match = progress.match(/^out_time_us=(\d+)\r?$/m);
			if (!match || !/^frame=\s*[1-9]\d*\r?$/m.test(progress)) return;
			started = true;
			clearTimeout(timeout);
			const estimate = Date.now() - Math.round(Number(match[1]) / 1000);
			resolve(firstFrameAt ?? Math.max(launchedAt, estimate));
		});
		void closed.then(() => {
			clearTimeout(timeout);
			if (!started) reject(new Error(error || "No frames from X11"));
		});
	});
	return {
		ready,
		kill() {
			expected = true;
			child.kill("SIGKILL");
		},
		async finish() {
			expected = true;
			if (child.stdin.writable) child.stdin.end("q\n");
			const timeout = setTimeout(() => child.kill("SIGKILL"), 10000);
			const code = await closed;
			clearTimeout(timeout);
			if (code !== 0) throw new Error(error || "X11 capture was interrupted");
		},
	};
}

// X11 timestamps come from the wall clock. Closing a segment on pause excludes
// the gap without synthesizing frames or advancing the independent cursor track.
class X11Capture {
	private segment: ReturnType<typeof recordSegment> | null = null;
	private parts: string[] = [];
	private control: Promise<void> = Promise.resolve();
	private stopping = false;
	private failure: unknown;
	constructor(
		private readonly source: SelectedSource,
		private readonly size: string,
		private readonly binary: string,
		private readonly directory: string,
		private readonly guard: RecordingProcessGuard,
		private readonly interrupted: () => void,
		readonly release: () => void,
	) {}
	get currentSegment() {
		return this.segment;
	}
	async begin() {
		const name = `part-${this.parts.length}.mp4`;
		const segment = recordSegment(
			this.binary,
			this.source.id ?? "",
			path.join(this.directory, name),
			this.guard,
			this.interrupted,
		);
		this.segment = segment;
		try {
			const start = await segment.ready;
			this.parts.push(name);
			return start;
		} catch (error) {
			segment.kill();
			await segment.finish().catch(() => undefined);
			this.segment = null;
			await fs.unlink(path.join(this.directory, name)).catch(() => undefined);
			throw error;
		}
	}
	private async finishPart() {
		const segment = this.segment;
		this.segment = null;
		await segment?.finish();
	}
	changePaused(paused: boolean) {
		if (this.stopping) return Promise.reject(new Error("Recording is stopping"));
		const change = this.control.then(async () => {
			if (this.failure) throw this.failure;
			if (paused && this.segment) {
				const segment = this.segment;
				try {
					await this.finishPart();
				} catch (error) {
					this.failure = error;
					this.interrupted();
					throw error;
				}
				// FFmpeg polls for q and can capture several more frames before closing.
				// Every following cursor timestamp must include those frames.
				const closedAt = Date.now();
				const file = path.join(this.directory, this.parts[this.parts.length - 1]);
				const duration = (await probeVideoStreamDuration(file))?.durationSeconds;
				const boundary =
					duration && duration > 0
						? (await segment.ready) + Math.round(duration * 1000)
						: closedAt;
				pauseCursorCaptureAtBoundary(boundary);
			} else if (!paused && !this.segment) {
				if ((await verifyWindow(this.source)) !== this.size)
					throw new Error("Window size changed while paused");
				if (this.stopping) return;
				resumeCursorCapture(await this.begin());
				void seedX11Cursor();
			}
		});
		this.control = change.catch(() => undefined);
		return change;
	}
	kill() {
		this.stopping = true;
		this.segment?.kill();
	}
	async stop() {
		this.stopping = true;
		const boundary = Date.now();
		await this.control;
		// Ignore HUD/editor activity while FFmpeg drains and remuxes the segments.
		if (isCursorCaptureActive) pauseCursorCaptureAtBoundary(boundary);
		await this.finishPart().catch((error) => {
			this.failure = error;
		});
		const output = path.join(path.dirname(this.directory), `recording-${Date.now()}.mp4`);
		const list = path.join(this.directory, "segments.txt");
		// Only generated basenames can enter FFmpeg's concat manifest.
		await fs.writeFile(list, this.parts.map((name) => "file " + name + "\n").join(""), {
			flag: "wx",
		});
		await exec(
			this.binary,
			[
				"-nostdin",
				"-v",
				"error",
				"-n",
				"-f",
				"concat",
				"-safe",
				"1",
				"-i",
				list,
				"-c",
				"copy",
				"-movflags",
				"+faststart",
				output,
			],
			{ timeout: 120000 },
		);
		const result = await finalizeStoredVideo(output);
		if (this.failure)
			return { ...result, error: "X11 recording interrupted. Saved available frames." };
		await Promise.all(
			[list, ...this.parts.map((name) => path.join(this.directory, name))].map((file) =>
				fs.unlink(file).catch(() => undefined),
			),
		);
		await fs.rmdir(this.directory).catch(() => undefined);
		return result;
	}
}

let active: X11Capture | null = null;
export function isX11CaptureActive() {
	return active !== null;
}
// A stationary cursor produces no hook events. Seed once per segment and never
// replace a fresher hardware event with the asynchronous query's older position.
export async function seedX11Cursor() {
	const session = active;
	if (!session || linuxCursorScreenPoint) return;
	const segment = session.currentSegment;
	try {
		const { stdout } = await exec("/usr/bin/xdotool", ["getmouselocation", "--shell"], {
			timeout: 700,
		});
		const x = /^X=(-?\d+)$/m.exec(stdout);
		const y = /^Y=(-?\d+)$/m.exec(stdout);
		if (
			x &&
			y &&
			active === session &&
			session.currentSegment === segment &&
			segment &&
			isCursorCaptureActive &&
			!isCursorCapturePaused() &&
			!linuxCursorScreenPoint
		) {
			setLinuxCursorScreenPoint({ x: Number(x[1]), y: Number(y[1]), space: "x11-root", updatedAt: Date.now() });
		}
	} catch {
		// Without xdotool the first native input event supplies the initial point.
	}
}

export function killX11Capture() {
	active?.kill();
}

export async function startX11Capture(
	source: SelectedSource,
	guard: RecordingProcessGuard,
	interrupted: () => void,
	closed: () => void,
) {
	if (active) throw new Error("An X11 recording is already active");
	const [size, binary, dir] = await Promise.all([
		verifyWindow(source),
		getFfmpegBinaryPath(),
		getRecordingsDir(),
	]);
	const workspace = await fs.mkdtemp(path.join(dir, ".x11-"));
	const release = guard.holdAcrossSegments();
	const capture = new X11Capture(source, size, binary, workspace, guard, interrupted, () => {
		release();
		closed();
	});
	active = capture;
	try {
		return await capture.begin();
	} catch (error) {
		active = null;
		release();
		await fs.rmdir(workspace).catch(() => undefined);
		throw error;
	}
}

export async function setX11CapturePaused(paused: boolean) {
	if (!active) return { success: false };
	try {
		await active.changePaused(paused);
		return { success: true };
	} catch (error) {
		return { success: false, error: String(error) };
	}
}

export async function stopX11Capture() {
	const session = active;
	if (!session) return { success: false, message: "No active X11 capture" };
	try {
		return await session.stop();
	} catch (error) {
		return {
			success: false,
			message: "Could not finalize X11 recording",
			error: String(error),
		};
	} finally {
		active = null;
		session.release();
	}
}
