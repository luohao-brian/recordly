import { editorEndpoint } from "../../electron/local/agentBridge.ts";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { descriptions } from "./zh.mjs";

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
	return readOnly || scope === "edit" || scope === "local";
}
export async function accessLevel() {
	const dir = process.env.RECORDLY_AGENT_DIR,
		token = process.env.RECORDLY_AGENT_TOKEN;
	if (!dir || !token) return null;
	try {
		const data = JSON.parse(await readFile(join(dir, "clients.json"), "utf8"));
		const hash = createHash("sha256").update(token).digest("hex");
		const grant = Object.values(data).find((g) => g.hash === hash);
		const connection = grant?.connection;
		if (
			!connection ||
			!scopes.includes(grant.scope) ||
			JSON.stringify(process.argv.slice(1)) !== JSON.stringify(connection.args) ||
			Object.entries(connection.env).some(([key, value]) => process.env[key] !== value) ||
			connection.command !== process.execPath ||
			connection.env.RECORDLY_EDITOR_SOCKET !== editorEndpoint(dir) ||
			!connection.env.RECORDLY_FFMPEG
		)
			return null;
		return grant.scope;
	} catch {
		return null;
	}
}
