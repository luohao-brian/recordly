import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { z } from "zod";
import { registerDesktopWindows } from "./desktopWindows.mjs";
import { editorEndpoint } from "../../electron/local/agentBridge.ts";

test("the editor endpoint is a profile-specific local pipe on Windows only", () => {
	const dir = join(tmpdir(), "recordly profile");
	const pipe = editorEndpoint(dir, "win32");
	assert.match(pipe, /^\\\\\.\\pipe\\recordly-mcp-[a-f0-9]{16}$/);
	assert.notEqual(pipe, editorEndpoint(dir + "2", "win32"));
	for (const os of ["darwin", "linux"])
		assert.equal(editorEndpoint(dir, os), join(dir, "editor.sock"));
});

async function setup(t) {
	const media = await mkdtemp(join(tmpdir(), "recordly-window-"));
	t.after(() => rm(media, { recursive: true, force: true }));
	const id = "a".repeat(64),
		screen = "b".repeat(64),
		recordingId = randomUUID(),
		calls = [],
		saved = [];
	const state = { status: "idle" };
	const prior = new Map();
	const api = {},
		input = new EventEmitter();
	registerDesktopWindows({
		input,
		media,
		title: z.string(),
		ProjectError: Error,
		read: async (name) => {
			saved.push({ name });
			return { project: { videoPath: join(media, "take.mp4") }, revision: "desktop" };
		},
		create: async (path, end, title) => {
			saved.push({ path, end, title });
			return { name: title + ".recordly" };
		},
		send: async (request) => {
			calls.push(request);
			if (request.op === "status" && prior.has(request.recordingId))
				return { ...state, completed: prior.get(request.recordingId) };
			if (request.op === "list")
				return {
					sources: [
						{ kind: "screen", sourceId: screen, name: "Board screen" },
						{ kind: "window", name: "Board window", sourceId: id },
					],
				};
			if (request.op === "start") {
				Object.assign(state, { recordingId, status: "recording" });
				return { recordingId, status: "starting" };
			}
			if (request.op === "stop") {
				state.completed = {
					recordingId,
					fileName: "take.mp4",
					projectName: "sample.recordly",
				};
				state.status = "closed";
				delete state.recordingId;
			}
			return { ...state };
		},
		tool(key, _, schema, run) {
			api[key] = async (args = {}) => run(z.object(schema).parse(args));
		},
	});
	return { media, id, screen, state, api, input, recordingId, calls, saved, prior };
}
test("only a freshly listed window can start, no display or silent background downgrade", async (t) => {
	const { api, id, screen, calls } = await setup(t);
	assert.deepEqual(await api.list_windows({ application: "board" }), [
		{ title: "Board window", id, background: false },
	]);
	for (const extra of [
		{ id: screen },
		{ id: "c".repeat(64) },
		{ id, background: true },
		{ id, webcam: true },
	])
		await assert.rejects(api.start_recording({ title: "QA", ...extra }));
	assert.ok(!calls.some((x) => x.op === "start"));
});
test("only the original recording can be stopped, including on stdio disconnect", async (t) => {
	const { api, id, state, input, calls } = await setup(t);
	await api.start_recording({ id, title: "QA" });
	await assert.rejects(api.stop_recording({ recordingId: randomUUID() }));
	await assert.rejects(api.start_recording({ id, title: "QA again" }));
	state.recordingId = randomUUID();
	input.emit("end");
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(!calls.some((x) => x.op === "stop"));
});
test("save a decodable foreground take only after the matching HUD receipt", async (t) => {
	const { media, id, api, recordingId, saved, calls, state } = await setup(t);
	execFileSync(process.env.RECORDLY_FFMPEG || "ffmpeg", [
		"-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		"color=size=96x64:rate=10:duration=1",
		"-c:v",
		"libx264",
		join(media, "take.mp4"),
	]);
	const start = await api.start_recording({ id, title: "sample", maxSeconds: 6 });
	assert.equal(start.recordingId, recordingId);
	assert.deepEqual(
		calls.find((x) => x.op === "start"),
		{
			kind: "capture",
			op: "start",
			sourceId: id,
			projectTitle: "sample",
			microphone: false,
			systemAudio: false,
			webcam: false,
			maxSeconds: 6,
		},
	);
	assert.equal((await api.recording_status()).state, "recording");
	const end = await api.stop_recording({ recordingId });
	assert.equal(end.state, "completed");
	assert.equal(end.durationMs, 1000);
	assert.equal(end.width, 96);
	assert.equal(end.revision, "desktop");
	assert.deepEqual(saved, [{ name: "sample.recordly" }]);
	assert.equal(end.hasAudio, false);
	assert.equal(saved.length, 1);
	await assert.rejects(api.recover_recording({ recordingId: randomUUID(), title: "different" }));
	state.completed.fileName = "../outside.mp4";
	await assert.rejects(api.recover_recording({ recordingId, title: "bad path" }));
	assert.equal(saved.length, 1);
});

test("window status selects its receipt even after another recording", async (t) => {
	const { api, state, recordingId, prior } = await setup(t);
	prior.set(recordingId, { recordingId, fileName: "take.mp4" });
	state.completed = { recordingId: randomUUID(), fileName: "next.mp4" };
	assert.equal((await api.recording_status({ recordingId })).fileName, "take.mp4");
	assert.equal((await api.recording_status()).completed.fileName, "next.mp4");
});
