import { editorEndpoint } from "../../electron/local/agentBridge.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { allowed, scopes } from "./authorization.mjs";

test("unknown tools stay disabled under all grants", () => {
	for (const scope of scopes)
		for (const key of ["export_remote", "new_tool", "constructor", "record_demo"])
			assert.equal(allowed(scope, key, true), false);
});
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("managed client filters permissions and checks revocation between calls", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "recordly-grants-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const media = join(dir, "media");
	await mkdir(media);
	const token = randomUUID();
	const hash = createHash("sha256").update(token).digest("hex");
	const connection = {
		command: process.execPath,
		args: [join(import.meta.dirname, "server.mjs"), dir, media, "--capture"],
		env: {
			RECORDLY_AGENT_DIR: dir,
			RECORDLY_AGENT_TOKEN: token,
			RECORDLY_EDITOR_SOCKET: editorEndpoint(dir),
			RECORDLY_FFMPEG: "/fixture/ffmpeg",
		},
	};
	const set = (scope) =>
		writeFile(
			join(dir, "clients.json"),
			JSON.stringify(scope ? { other: { hash, scope, connection } } : {}),
		);
	// A grant with a valid token and matching environment still cannot redirect
	// the only outgoing editor connection to another profile.
	const original = connection.env.RECORDLY_EDITOR_SOCKET;
	connection.env.RECORDLY_EDITOR_SOCKET = editorEndpoint(dir + "-other");
	await set("local");
	const denied = spawnSync(connection.command, connection.args, {
		env: { ...process.env, ...connection.env },
		encoding: "utf8",
		timeout: 8000,
	});
	assert.equal(denied.status, 1);
	assert.match(denied.stderr, /未获本机授权/);
	connection.env.RECORDLY_EDITOR_SOCKET = original;
	for (const scope of ["read", "edit", "capture", "local", "frames", "export"]) {
		await set(scope);
		const client = new Client({ name: "test", version: "1" });
		try {
			await client.connect(new StdioClientTransport(connection));
			const { tools } = await client.listTools();
			for (const tool of tools)
				assert.ok(!JSON.stringify(tool.inputSchema).includes("p{Cc}"), tool.name);
			const names = tools.map((t) => t.name);
			assert.equal(names.includes("request_share"), false);
			assert.equal(names.includes("export_mp4"), ["local", "export"].includes(scope));
			assert.equal(names.includes("list_projects"), scope !== "capture");
			assert.equal(names.includes("record_demo"), false);
			assert.equal(names.includes("doctor"), true);
			assert.equal(names.includes("preview_frames"), scope === "frames");
			assert.equal(names.includes("rewind_conversation"), ["edit", "local"].includes(scope));
			assert.equal(
				names.includes("start_native_recording"),
				["local", "capture"].includes(scope),
			);
			for (const action of [
				"list_windows",
				"start_recording",
				"stop_recording",
				"recover_recording",
				"recording_status",
			])
				assert.equal(names.includes(action), ["local", "capture"].includes(scope));
			assert.equal(names.includes("get_frames"), scope === "frames");
			assert.equal(names.includes("trash_project"), false);
			assert.equal(names.includes("transcribe"), ["edit", "local"].includes(scope));
			assert.equal(names.includes("export_png"), ["local", "export"].includes(scope));
			if (scope === "capture") continue;
			const list = () => client.callTool({ name: "list_projects", arguments: {} });
			assert.ok(!(await list()).isError);
			await set(null);
			assert.match((await list()).content[0].text, /撤销/);
		} finally {
			await client.close();
		}
	}
});

test("standalone servers require a desktop grant", async () => {
	const result = spawnSync(
		process.execPath,
		[join(import.meta.dirname, "server.mjs"), tmpdir()],
		{ env: {}, encoding: "utf8", timeout: 5000 },
	);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /未获本机授权/);
});
