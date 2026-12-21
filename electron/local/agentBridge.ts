import { createHash } from "node:crypto";
import { join } from "node:path";
import { allowsEditorRequest, type Scope } from "../../services/recordly-mcp/permissions.mjs";

// The editor and the stdio service must bind the grant to exactly the same
// per-profile endpoint. Never accept an arbitrary pipe supplied by a client.
export function editorEndpoint(directory: string, platform = process.platform) {
	if (platform === "win32") {
		const profile = createHash("sha256").update(directory).digest("hex").slice(0, 16);
		return "\\\\.\\pipe\\recordly-mcp-" + profile;
	}
	return join(directory, "editor.sock");
}

// Preserve installed grants. Upstream edit includes export, our edit does not.
export const nativeScope = new Map<string, Scope>([
	["read", "read"],
	["edit", "custom:read,edit"],
	["capture", "capture"],
	["export", "custom:read,export"],
	["frames", "read"],
	["local", "custom:read,edit,export,capture"],
]);

export function allowsLocalRequest(
	scope: string,
	request: Parameters<typeof allowsEditorRequest>[1],
) {
	const native = nativeScope.get(scope);
	if (!native) return false;
	if (request.kind === "preview") return scope === "frames";
	if (request.kind === "open" || request.kind === "close_background")
		return scope !== "capture" && scope !== "read";
	if (request.kind === "edit") {
		const edit = request.edit;
		if (!edit || edit.op === "request_share" || edit.op === "share_status") return false;
		if (edit.action === "captions" && edit.op === "read")
			return scope === "edit" || scope === "local";
	}
	return allowsEditorRequest(native, request);
}
