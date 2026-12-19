import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Exercise the event/poll state machine without listening to any real input.
test(
	"foreground window events respect the selected window and preserve short presses",
	{
		skip: process.platform !== "darwin",
	},
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "recordly-pointer-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const main = join(dir, "main.swift");
		await writeFile(
			main,
			`
import AppKit
let frame = CGRect(x: 30, y: 80, width: 400, height: 200)
let global = CGPoint(x: 70, y: 100)
let remote = CGPoint(x: 330, y: 180)
var track = WindowPointerTrack(id: 5, frame: frame)
track.poll(ms: 0, point: global, front: true, pressed: nil)
track.receive(ms: 1, target: 4, front: true, point: remote, type: .leftMouseDown)
track.receive(ms: 2, target: 5, front: false, point: remote, type: .leftMouseDown)
track.receive(ms: 3, target: 5, front: true, point: .zero, type: .leftMouseDown)
assert(track.samples.count == 1)
track.receive(ms: 4, target: 5, front: true, point: remote, type: .leftMouseDown)
track.receive(ms: 9, target: 5, front: true, point: remote, type: .leftMouseUp)
let lead = videoLeadMs(firstFrame: 10.00, ready: 10.085, duration: 5.0)
assert(lead == 85)
assert(videoLeadMs(firstFrame: nil, ready: 10.00, duration: 5.0) == 0)
assert(videoLeadMs(firstFrame: 12.0, ready: 10.00, duration: 5.0) == 0)
assert(videoLeadMs(firstFrame: 0.0, ready: 10.00, duration: 5.0) == 0)
let corrected = track.samples.map { $0.shifted(by: lead) }
assert(corrected.map { $0.timeMs } == [85,89,94])
assert(corrected[1].interactionType == "click" && corrected[1].cx == 0.75)
track.poll(ms: 16, point: global, front: true, pressed: nil)
assert(track.samples.map { $0.interactionType } == ["move", "click", "mouseup", "move"])
assert(track.samples.last!.cx == 0.75 && track.samples.last!.cy == 0.5)
track.poll(ms: 32, point: CGPoint(x: 230, y: 180), front: true, pressed: nil)
assert(track.samples.last!.cx == 0.5)
track.poll(ms: 48, point: global, front: false, pressed: nil)
assert(!track.samples.last!.cursorVisible && track.samples.last!.cx == 0.5)
var fallback = WindowPointerTrack(id: 5, frame: frame)
for (i, pressed) in [true, true, false, true, false].enumerated() {
  fallback.poll(ms: i * 16, point: global, front: i > 0, pressed: pressed)
}
assert(fallback.samples.map { $0.interactionType } == ["move", "move", "mouseup", "click", "mouseup"])
`,
		);
		const file = join(dir, "test-window-pointer");
		execFileSync("/usr/bin/swiftc", [
			join(import.meta.dirname, "WindowPointer.swift"),
			main,
			"-o",
			file,
		]);
		execFileSync(file);
	},
);
