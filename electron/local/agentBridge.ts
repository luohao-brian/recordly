import { createHash } from "node:crypto";
import { join } from "node:path";

// The editor and the stdio service must bind the grant to exactly the same
// per-profile endpoint. Never accept an arbitrary pipe supplied by a client.
export function editorEndpoint(directory: string, platform = process.platform) {
	if (platform === "win32") {
		const profile = createHash("sha256").update(directory).digest("hex").slice(0, 16);
		return "\\\\.\\pipe\\recordly-mcp-" + profile;
	}
	return join(directory, "editor.sock");
}
