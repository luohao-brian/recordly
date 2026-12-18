import path from "node:path";

type Receipt = {
	recordingId: string;
	fileName: string;
	projectName?: string;
	projectPending?: boolean;
};
let pending: { receipt: Receipt; title: string } | undefined;

// The HUD opens the native editor, which auto-saves the first project with
// its real pointer track and zooms. Bind the requested name to that save.
export function bindWindowProject(receipt: Receipt, title: unknown) {
	pending = undefined;
	if (
		typeof title !== "string" ||
		!/^(?!\.)(?!.*[. ]$)[^/\\:<>"|?*\p{Cc}]{1,75}$/u.test(title) ||
		/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title)
	)
		return;
	receipt.projectPending = true;
	pending = { receipt, title };
}

function isPendingWindowTake(mediaDirectory: string, videoPath: string): boolean {
	return Boolean(pending && videoPath === path.join(mediaDirectory, pending.receipt.fileName));
}

export async function isPendingWindowSession(
	videoPath: string,
	getDirectory: () => Promise<string>,
) {
	const entry = pending;
	if (!entry || path.basename(videoPath) !== entry.receipt.fileName) return false;
	const directory = await getDirectory();
	return entry === pending && isPendingWindowTake(directory, videoPath);
}

export function windowProjectForSave(directory: string, project: unknown) {
	const entry = pending;
	if (
		!entry ||
		!project ||
		typeof project !== "object" ||
		!("videoPath" in project) ||
		typeof project.videoPath !== "string" ||
		!isPendingWindowTake(path.dirname(directory), project.videoPath)
	)
		return;
	return {
		title: entry.title,
		published(file: string) {
			if (entry !== pending) return;
			entry.receipt.projectName = path.basename(file);
			delete entry.receipt.projectPending;
			pending = undefined;
		},
	};
}
