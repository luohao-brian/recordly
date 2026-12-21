import { describe, expect, it } from "vitest";
import { allowsLocalRequest, nativeScope } from "./agentBridge";

describe("installed grants on the editor socket", () => {
	for (const scope of nativeScope.keys()) {
		it("applies upstream access and local restrictions for " + scope, () => {
			const can = (kind: string, action?: string, op?: string) =>
				allowsLocalRequest(scope, { kind, edit: action ? { action, op } : undefined });
			for (const kind of ["demo", "trash", "unknown", "edit"]) expect(can(kind)).toBe(false);
			for (const op of ["request_share", "share_status"])
				expect(can("edit", "workflow", op)).toBe(false);
			const edit = ["local", "edit"].includes(scope);
			const publish = ["local", "export"].includes(scope);
			expect(can("doctor")).toBe(true);
			expect(can("capture")).toBe(["local", "capture"].includes(scope));
			expect(can("preview")).toBe(scope === "frames");
			expect(can("edit", "captions", "read")).toBe(edit);
			expect(can("edit", "captions", "suggest_cuts")).toBe(scope !== "capture");
			expect(can("edit", "captions", "export")).toBe(publish);
			expect(can("edit", "workflow", "apply_preset")).toBe(edit);
			for (const kind of ["export", "status", "cancel"]) expect(can(kind)).toBe(publish);
			for (const kind of ["open", "close_background"])
				expect(can(kind)).toBe(!["capture", "read"].includes(scope));
		});
	}
	it("never accepts an upstream-only scope from a local client", () => {
		expect(allowsLocalRequest("full", { kind: "doctor" })).toBe(false);
	});
});
