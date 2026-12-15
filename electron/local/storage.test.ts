import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { libraryPaths } from "./storage";

it("keeps the profile's library separate from the build and development data", () => {
	const home = mkdtempSync(path.join(tmpdir(), "recordly-paths-"));
	try {
		const initial = libraryPaths(home, home, true);
		expect(initial.library).toBe(path.join(home, "Movies", "Recordly"));
		mkdirSync(initial.profileDir);
		const file = path.join(initial.profileDir, "library.json");
		const root = path.join(home, "custom");
		writeFileSync(file, JSON.stringify({ root }));
		expect(libraryPaths(home, home, true)).toMatchObject({
			media: path.join(root, "Media"),
			exportsDir: path.join(root, "Exports"),
		});
		expect(libraryPaths(home, home, false).library).toBe(
			path.join(home, "Movies", "Recordly-dev"),
		);
		writeFileSync(file, JSON.stringify({ root: "../relative" }));
		expect(() => libraryPaths(home, home, true)).toThrow(/root/);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});
