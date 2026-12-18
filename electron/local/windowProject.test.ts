import path from "node:path";
import { expect, it } from "vitest";
import { bindWindowProject, isPendingWindowSession, windowProjectForSave } from "./windowProject";

it("binds a requested title only to the native first save of the right video", async () => {
	const receipt = { recordingId: "one", fileName: "take.webm" };
	const directory = path.join("media", "Projects");
	const project = { videoPath: path.join("media", "take.webm") };
	bindWindowProject(receipt, "演示");
	const directoryPath = async () => "media";
	expect(await isPendingWindowSession(project.videoPath, directoryPath)).toBe(true);
	expect(await isPendingWindowSession(path.join("other", "take.webm"), directoryPath)).toBe(
		false,
	);
	expect(windowProjectForSave(directory, { videoPath: "other.webm" })).toBeUndefined();
	expect(windowProjectForSave("other", project)).toBeUndefined();
	const take = windowProjectForSave(directory, project);
	expect(take?.title).toBe("演示");
	take?.published(path.join(directory, "演示 1.recordly"));
	expect(await isPendingWindowSession(project.videoPath, directoryPath)).toBe(false);
	expect(receipt).toEqual({
		recordingId: "one",
		fileName: "take.webm",
		projectName: "演示 1.recordly",
	});
	expect(windowProjectForSave(directory, project)).toBeUndefined();
});

it("never flags a replacement or an unrelated session during handoff", async () => {
	const take = { recordingId: "a", fileName: "take.webm" };
	bindWindowProject(take, "Take");
	const pending = isPendingWindowSession(path.join("media", take.fileName), async () => "media");
	bindWindowProject({ ...take, recordingId: "b" }, "Other");
	expect(await pending).toBe(false);
	bindWindowProject(take, undefined);
	expect(
		await isPendingWindowSession("manual.webm", async () => {
			throw Error("Unrelated sessions need no directory lookup");
		}),
	).toBe(false);
});

it("ignores late saves, manual recordings and invalid Windows filenames", () => {
	const receipt = { recordingId: "prior", fileName: "take.mp4" };
	const project = { videoPath: path.join("media", "take.mp4") };
	const folder = path.join("media", "Projects");
	bindWindowProject(receipt, "Old");
	const take = windowProjectForSave(folder, project);
	for (const title of [undefined, "../outside", "NUL", "demo ", "a:b", "test?", "other\\file"]) {
		bindWindowProject({ recordingId: "new", fileName: "take.mp4" }, title);
		expect(windowProjectForSave(folder, project)).toBeUndefined();
	}
	take?.published("late.recordly");
	expect(receipt).not.toHaveProperty("projectName");
});
