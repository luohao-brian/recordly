import { describe, expect, it, vi } from "vitest";
import { updateConfig } from "./agentConnections";

vi.mock("electron", () => ({ app: {} }));
vi.mock("../ipc/ffmpeg/binary", () => ({}));
vi.mock("../ipc/project/manager", () => ({}));
const old = {
	command: "node",
	args: ["serve", "old-grant"],
};
const updated = { ...old, args: ["serve", "replacement-grant"] };
describe("managed MCP clients", () => {
	for (const client of [
		"claude",
		"cursor",
		"vscode",
		"claudeCode",
		"prime",
		"pi",
		"opencode",
	] as const) {
		it("preserves unrelated settings for " + client, () => {
			const key =
				client === "vscode" ? "servers" : client === "opencode" ? "mcp" : "mcpServers";
			const initial = { appearance: "light", [key]: { other: { command: "other" } } };
			const added = updateConfig(client, JSON.stringify(initial), undefined, old);
			expect(() => updateConfig(client, added, undefined, updated)).toThrow();
			const changed = updateConfig(client, added, old, updated);
			expect(JSON.parse(changed)[key].recordly).toEqual(
				client === "opencode"
					? {
							type: "local",
							command: ["node", ...updated.args],
							enabled: true,
							timeout: 900000,
						}
					: client === "pi"
						? { ...updated, timeout: 900 }
						: ["prime", "vscode"].includes(client)
							? { type: "stdio", ...updated }
							: updated,
			);
			expect(JSON.parse(updateConfig(client, changed, updated))).toEqual(initial);
		});
	}
	it("rotates and removes only the workspace Codex block", () => {
		const original = '[mcp_servers.other]\ncommand = "elsewhere"\n';
		const added = updateConfig("codex", original, undefined, old);
		const changed = updateConfig("codex", added, old, updated);
		expect(changed).not.toContain("old-grant");
		expect(changed).toContain("replacement-grant");
		expect(updateConfig("codex", changed, updated)).toEqual(original);
	});
	it("adds DSH without rewriting other patches and refuses a modified block", () => {
		const original = "- config: {}\n";
		const added = updateConfig("dsh", original, undefined, old);
		expect(added).toContain("serverName: recordly");
		expect(updateConfig("dsh", added, old)).toBe(original);
		expect(() => updateConfig("dsh", added.replace("900000", "50"), old)).toThrow();
	});
	it("rejects unmanaged and malformed client settings", () => {
		expect(() =>
			updateConfig("codex", "[mcp_servers.recordly]", undefined, old),
		).toThrow();
		expect(() => updateConfig("vscode", "{ // custom }", undefined, old)).toThrow();
		expect(() => updateConfig("claude", "[]", undefined, old)).toThrow();
	});
});
