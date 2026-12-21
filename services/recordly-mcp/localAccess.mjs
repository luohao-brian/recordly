import { editorEndpoint, nativeScope } from "../../electron/local/agentBridge.ts";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { allowed as upstreamAllows } from "./authorization.mjs";

// Only reviewed tools may inherit an existing installation's grants. The
// compatibility check reports new upstream tools even if admission rejects them.
const reviewed = new Set(
	`
accept_changes apply_preset batch_edit begin_review cancel_export check_video
close_background compare_edits compare_preview control_editor doctor edit_audio edit_captions
edit_clips edit_effect edit_timeline edit_visuals edit_zoom export_audio export_captions
export_gif export_mp4 export_png export_status get_contact_sheet get_editor_state get_frames
import_video inspect_audio inspect_project list_capture_sources list_checkpoints list_media
list_presets list_projects list_windows native_recording_status open_project pause_recording
preview_contact_sheet preview_edits preview_frames read_captions recording_status
recover_recording redo_edit reject_changes replace_interval restore_checkpoint
resume_recording review_changes review_edits rewind_conversation save_checkpoint
save_edited_copy set_pointer_track start_native_recording start_recording
stop_native_recording stop_recording suggest_cuts switch_caption_track transcribe
translate_captions undo_edit wait_for_recording
`
		.trim()
		.split(/\s+/),
);

export const scopes = [...nativeScope.keys()];
const images = new Set([
	"get_frames",
	"get_contact_sheet",
	"compare_edits",
	"preview_frames",
	"compare_preview",
	"preview_contact_sheet",
	"review_edits",
]);
export function allowed(scope, key, readOnly) {
	if (!nativeScope.has(scope) || !reviewed.has(key)) return false;
	if (images.has(key)) return scope === "frames";
	if (key === "read_captions") return scope === "edit" || scope === "local";
	if (key === "open_project" || key === "close_background")
		return scope !== "read" && scope !== "capture";
	return upstreamAllows(nativeScope.get(scope), key, readOnly);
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
