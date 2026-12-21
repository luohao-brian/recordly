// Compare the real stdio interfaces without opening an editor or any user projects.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editorEndpoint } from "../../electron/local/agentBridge.ts";
import { allowed, scopes } from "./localAccess.mjs";

const excluded = ["record_demo", "request_share", "share_status", "trash_project"];
const windows = [
	"list_windows",
	"start_recording",
	"stop_recording",
	"recording_status",
	"recover_recording",
];
const additions = ["export_png", ...(process.platform === "darwin" ? [] : windows)];
const dir = await mkdtemp(join(tmpdir(), "recordly-contract-"));
const media = join(dir, "media");

async function list(server, scope) {
	const token = randomUUID();
	const connection = {
		command: process.execPath,
		args: [server, dir, media, "--capture"],
		env: {
			RECORDLY_AGENT_TOKEN: token,
			RECORDLY_EDITOR_SOCKET: editorEndpoint(dir),
			RECORDLY_FFMPEG: join(dir, "ffmpeg"),
		},
	};
	if (scope) {
		connection.env.RECORDLY_AGENT_DIR = dir;
		const hash = createHash("sha256").update(token).digest("hex");
		await writeFile(
			join(dir, "clients.json"),
			JSON.stringify({ test: { hash, scope, connection } }),
		);
	}
	const client = new Client({ name: "compatibility", version: "1" });
	try {
		await client.connect(new StdioClientTransport(connection));
		const tools = new Map();
		let cursor;
		do {
			const page = await client.listTools({ cursor });
			for (const tool of page.tools) {
				assert(!tools.has(tool.name), "Duplicate tool: " + tool.name);
				tools.set(tool.name, tool);
			}
			cursor = page.nextCursor;
		} while (cursor);
		return tools;
	} finally {
		await client.close();
	}
}

try {
	await mkdir(media);
	const reference = await list(process.argv[2]);
	for (const name of excluded) assert(reference.delete(name), "Review exclusion: " + name);
	for (const name of additions) assert(!reference.has(name), "Adopt upstream tool: " + name);
	const local = new Map();
	for (const scope of scopes) {
		const tools = await list(join(import.meta.dirname, "server.mjs"), scope);
		for (const [name, tool] of tools) {
			assert(!excluded.includes(name), scope + " exposed " + name);
			if (local.has(name)) assert.deepEqual(tool, local.get(name), name);
			local.set(name, tool);
		}
	}
	assert.deepEqual([...local.keys()].sort(), [...reference.keys(), ...additions].sort());
	for (const [name, tool] of reference) {
		const actual = local.get(name);
		if (name === "start_recording" && process.platform === "darwin") {
			assert(!Object.hasOwn(tool.inputSchema.properties, "autoZoom"));
			assert.deepEqual(actual.inputSchema.properties.autoZoom, {
				type: "boolean",
				default: true,
			});
			delete actual.inputSchema.properties.autoZoom;
		}
		for (const key of ["inputSchema", "outputSchema", "annotations"])
			assert.deepEqual(actual[key], tool[key], name + " changed " + key);
	}
	for (const name of additions) assert(allowed("local", name, false), name);
	console.log(
		process.platform,
		reference.size,
		"upstream tools match,",
		additions.length,
		"local extensions,",
		excluded.length,
		"excluded,",
		scopes.length,
		"grants checked",
	);
} finally {
	await rm(dir, { recursive: true, force: true });
}
