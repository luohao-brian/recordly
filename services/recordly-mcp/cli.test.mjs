import { editorEndpoint } from "../../electron/local/agentBridge.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function setup(t, scope) {
	const dir = await mkdtemp(join(tmpdir(), "recordly cli-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const entry = join(import.meta.dirname, "cli.mjs");
	const token = randomUUID();
	const grant = {
		scope,
		hash: createHash("sha256").update(token).digest("hex"),
		connection: {
			command: process.execPath,
			args: [join(import.meta.dirname, "server.mjs"), dir, dir],
			env: {
				RECORDLY_AGENT_TOKEN: token,
				RECORDLY_AGENT_DIR: dir,
				RECORDLY_EDITOR_SOCKET: editorEndpoint(dir),
				RECORDLY_FFMPEG: "/testing/ffmpeg",
			},
		},
	};
	const file = join(dir, "clients.json");
	await writeFile(file, JSON.stringify({ cli: grant }));
	return { dir, entry, file };
}

test("offline upgrade checks every existing binding without writing grants or exposing them", async (t) => {
	const { dir, entry, file } = await setup(t, "read");
	const run = (profile = dir) =>
		promisify(execFile)(process.execPath, [entry, dir, "--verify-upgrade", profile]);
	const grants = JSON.parse(await readFile(file, "utf8"));
	const token = randomUUID();
	grants.opencode = structuredClone(grants.cli);
	grants.opencode.scope = "local";
	grants.opencode.connection.env.RECORDLY_AGENT_TOKEN = token;
	grants.opencode.hash = createHash("sha256").update(token).digest("hex");
	const previous = JSON.stringify(grants);
	await writeFile(file, previous);
	assert.equal((await run()).stdout.trim(), "Recordly grants OK");
	assert.equal(await readFile(file, "utf8"), previous);
	await assert.rejects(run(dir + "-other"), /已停止升级/);
	for (const change of [
		(g) => (g.connection.command = "other"),
		(g) => (g.connection.args[0] = "other"),
		(g) => (g.connection.env.RECORDLY_EDITOR_SOCKET = editorEndpoint(dir + "-other")),
		(g) => (g.scope = "unknown"),
		(g) => (g.hash = ""),
	]) {
		const data = JSON.parse(previous);
		change(data.opencode);
		await writeFile(file, JSON.stringify(data));
		await assert.rejects(run(), /已停止升级/);
	}
	await writeFile(file, token);
	await assert.rejects(run(), (error) => !error.stderr.includes(token) && error.stdout === "");
	await writeFile(file, "{}");
	await run();
	assert.equal(await readFile(file, "utf8"), "{}");
	await rm(file);
	await run();
	await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("CLI discovery, read-only calls, stdio serving and revocation", async (t) => {
	const { dir, entry, file } = await setup(t, "read");
	const run = async (...args) =>
		(await promisify(execFile)(process.execPath, [entry, dir, ...args], { timeout: 15000 }))
			.stdout;
	assert.equal(JSON.parse(await run("describe", "doctor")).name, "doctor");
	assert.deepEqual(JSON.parse(await run("call", "list_projects", "{}")), []);
	assert.equal(JSON.parse(await run("doctor")).scope, "read");
	await assert.rejects(run("call", "save_edited_copy", "{}"), /未授权/);
	const client = new Client({ name: "cli-test", version: "1" });
	try {
		await client.connect(
			new StdioClientTransport({ command: process.execPath, args: [entry, dir, "serve"] }),
		);
		assert.ok((await client.listTools()).tools.some((t) => t.name === "doctor"));
		await writeFile(file, "{}");
		assert.ok((await client.callTool({ name: "list_projects", arguments: {} })).isError);
	} finally {
		await client.close();
	}
	await assert.rejects(run("list"), /请先/);
});

test("CLI UTF-8 stdin can add ripples to a copy without losing native auto zooms", async (t) => {
	const { dir, entry } = await setup(t, "local");
	const name = "原始工程.recordly";
	const zoomRegions = [0.2, 0.5, 0.8].map((cx, i) => ({
		id: "zoom-" + i,
		mode: "auto",
		focusSpace: "source",
		focus: { cx, cy: 0.5 },
		startMs: 1000 + i * 4000,
		endMs: 3000 + i * 4000,
		depth: 3,
	}));
	const original = JSON.stringify({
		version: 2,
		videoPath: join(dir, "window.mp4"),
		editor: { cursorClickEffect: "none", zoomRegions },
	});
	await writeFile(join(dir, name), original);
	const call = async (tool, data) => {
		const result = promisify(execFile)(process.execPath, [entry, dir, "call", tool, "-"], {
			timeout: 15000,
		});
		result.child.stdin.end(JSON.stringify(data));
		return JSON.parse((await result).stdout);
	};
	const { revision } = await call("inspect_project", { name });
	for (const showCursor of [false, true]) {
		const title = showCursor ? "叠加指针和波纹" : "仅叠加波纹";
		const copy = await call("save_edited_copy", {
			name,
			revision,
			title,
			changes: { showCursor, cursorClickEffect: "ripple", cursorClickBounce: 0 },
		});
		assert.equal(copy.name, title + ".recordly");
		const updated = JSON.parse(await readFile(join(dir, copy.name), "utf8"));
		assert.equal(updated.videoPath, join(dir, "window.mp4"));
		assert.equal(updated.editor.showCursor, showCursor);
		assert.equal(updated.editor.cursorClickEffect, "ripple");
		assert.equal(updated.editor.cursorClickBounce, 0);
		assert.deepEqual(updated.editor.zoomRegions, zoomRegions);
	}
	assert.equal(await readFile(join(dir, name), "utf8"), original);
});
