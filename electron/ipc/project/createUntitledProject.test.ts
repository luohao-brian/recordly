import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createUntitledProject } from "./createUntitledProject";

const dirs: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
it.each([
	"supported",
	"ENOTSUP",
	"EOPNOTSUPP",
	"EPERM",
])("preserves existing and concurrent first saves on volumes with link status %s", async (code) => {
	if (code !== "supported") {
		vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error("Link failed"), { code }));
	}
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-new-"));
	dirs.push(dir);
	await fs.writeFile(path.join(dir, "Untitled Project.recordly"), "original");
	const paths = await Promise.all(
		[1, 2, 3].map((n) => createUntitledProject(dir, JSON.stringify({ id: n }))),
	);
	expect(paths.map((p) => path.basename(p)).sort()).toEqual([
		"Untitled Project 1.recordly",
		"Untitled Project 2.recordly",
		"Untitled Project 3.recordly",
	]);
	expect(await fs.readFile(path.join(dir, "Untitled Project.recordly"), "utf8")).toBe("original");
	for (let i = 0; i < paths.length; i++)
		expect(JSON.parse(await fs.readFile(paths[i], "utf8"))).toEqual({ id: i + 1 });
	expect((await fs.readdir(dir)).filter((p) => p.endsWith(".tmp"))).toEqual([]);
});

it("never replaces a named take or writes outside the library", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-named-"));
	dirs.push(dir);
	const first = await createUntitledProject(dir, "first", "演示");
	const next = await createUntitledProject(dir, "next", "演示");
	expect(path.basename(next)).toBe("演示 1.recordly");
	expect(await fs.readFile(first, "utf8")).toBe("first");
	await expect(createUntitledProject(dir, "bad", "../outside")).rejects.toThrow("Invalid");
});

it("skips directories occupying a project name when link reports EISDIR", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-new-"));
	dirs.push(dir);
	const existing = path.join(dir, "Untitled Project.recordly");
	await fs.mkdir(existing);
	vi.spyOn(fs, "link").mockRejectedValueOnce(
		Object.assign(new Error("Directory"), { code: "EISDIR" }),
	);
	const saved = await createUntitledProject(dir, "new");
	expect(path.basename(saved)).toBe("Untitled Project 1.recordly");
	expect(await fs.readFile(saved, "utf8")).toBe("new");
	expect((await fs.stat(existing)).isDirectory()).toBe(true);
});

it.each([
	true,
	false,
])("handles Windows EPERM only for an occupied directory (%s)", async (occupied) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-new-"));
	dirs.push(dir);
	const name = "Untitled Project.recordly";
	if (occupied) await fs.mkdir(path.join(dir, name));
	vi.spyOn(fs, "link").mockRejectedValueOnce(
		Object.assign(new Error("Directory"), { code: "EISDIR" }),
	);
	const denied = Object.assign(new Error("Copy denied"), { code: "EPERM" });
	vi.spyOn(fs, "copyFile").mockRejectedValueOnce(denied);
	const save = createUntitledProject(dir, "new");
	if (occupied) {
		expect(path.basename(await save)).toBe("Untitled Project 1.recordly");
		expect((await fs.stat(path.join(dir, name))).isDirectory()).toBe(true);
	} else {
		await expect(save).rejects.toBe(denied);
		expect(await fs.readdir(dir)).toEqual([]);
	}
});

it("reports failed exclusive copies and removes the staging file", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordly-new-"));
	dirs.push(dir);
	vi.spyOn(fs, "link").mockRejectedValue(
		Object.assign(new Error("Unsupported"), { code: "ENOTSUP" }),
	);
	vi.spyOn(fs, "copyFile").mockRejectedValue(
		Object.assign(new Error("Full"), { code: "ENOSPC" }),
	);
	await expect(createUntitledProject(dir, "new")).rejects.toMatchObject({ code: "ENOSPC" });
	expect(await fs.readdir(dir)).toEqual([]);
});
