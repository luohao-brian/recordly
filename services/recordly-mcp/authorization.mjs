import { editorEndpoint } from "../../electron/local/agentBridge.ts";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { descriptions } from "./zh.mjs";

import { permissionsForScope } from "./permissions.mjs";

const recording = new Set([
	"list_capture_sources",
	"start_native_recording",
	"native_recording_status",
	"pause_recording",
	"resume_recording",
	"stop_native_recording",
	"wait_for_recording",
	"list_windows",
	"start_recording",
	"stop_recording",
	"recording_status",
	"recover_recording",
]);
export function allowsTool(scope, key, readOnly) {
	const permissions = permissionsForScope(scope);
	if (key === "doctor") return permissions.size > 0;
	if (recording.has(key)) return permissions.has("capture");
	if (key === "record_demo") return permissions.has("demo");
	if (key === "trash_project") return permissions.has("trash");
	if (key === "request_share" || key === "share_status") return permissions.has("share");
	if (key.startsWith("export_") || key === "cancel_export") return permissions.has("export");
	return permissions.has(readOnly ? "read" : "edit");
}
const images = new Set([
	"get_frames",
	"get_contact_sheet",
	"compare_edits",
	"preview_frames",
	"compare_preview",
	"preview_contact_sheet",
	"review_edits",
]);
const blocked = new Set(["record_demo", "trash_project", "request_share", "share_status"]);
export const scopes = ["read", "edit", "capture", "export", "frames", "local"];
export function allowed(scope, key, readOnly) {
	if (!scopes.includes(scope) || !Object.hasOwn(descriptions, key) || blocked.has(key))
		return false;
	if (key === "doctor") return true;
	if (recording.has(key)) return scope === "local" || scope === "capture";
	if (scope === "capture") return false;
	if (images.has(key)) return scope === "frames";
	if (key.startsWith("export_") || key === "cancel_export")
		return ["export", "local"].includes(scope);
	if (["open_project", "close_background"].includes(key)) return scope !== "read";
	if (key === "read_captions") return ["edit", "local"].includes(scope);
	return scope === "local" || (readOnly && ["frames", "export"].includes(scope)) || allowsTool(scope, key, readOnly);
}
// The installer checks the same bindings as a live request, without starting a
// server or putting a saved token into the environment of another process.
function matchesGrant(grant, dir, token) {
	const connection = grant?.connection;
	return Boolean(
		typeof token === "string" &&
			token &&
			connection &&
			scopes.includes(grant.scope) &&
			connection.env?.RECORDLY_AGENT_TOKEN === token &&
			grant.hash === createHash("sha256").update(token).digest("hex") &&
			connection.command === process.execPath &&
			connection.env.RECORDLY_AGENT_DIR === dir &&
			connection.env.RECORDLY_EDITOR_SOCKET === editorEndpoint(dir) &&
			connection.env.RECORDLY_FFMPEG,
	);
}

export async function verifyInstalledGrants(dir, server) {
	const content = await readFile(join(dir, "clients.json"), "utf8").catch((error) => {
		if (error.code === "ENOENT") return "{}";
		throw error;
	});
	const grants = JSON.parse(content);
	if (!grants || typeof grants !== "object" || Array.isArray(grants)) return false;
	return Object.values(grants).every((grant) => {
		const connection = grant?.connection;
		return (
			Array.isArray(connection?.args) &&
			connection.args[0] === server &&
			isAbsolute(connection.args[1]) &&
			isAbsolute(connection.args[2]) &&
			matchesGrant(grant, dir, connection.env?.RECORDLY_AGENT_TOKEN)
		);
	});
}

export async function accessLevel() {
	const dir = process.env.RECORDLY_AGENT_DIR,
		token = process.env.RECORDLY_AGENT_TOKEN;
	if (!dir || !token) return null;
	try {
		const data = JSON.parse(await readFile(join(dir, "clients.json"), "utf8"));
		const grant = Object.values(data).find((g) => matchesGrant(g, dir, token));
		const connection = grant?.connection;
		if (
			!connection ||
			JSON.stringify(process.argv.slice(1)) !== JSON.stringify(connection.args) ||
			Object.entries(connection.env).some(([key, value]) => process.env[key] !== value)
		)
			return null;
		return grant.scope;
	} catch {
		return null;
	}
}
