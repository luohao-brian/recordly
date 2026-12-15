import { readFileSync } from "node:fs";
import path from "node:path";

// A library location belongs to a single profile. It never enters the build or a client grant template.
export function libraryPaths(home: string, appData: string, packaged: boolean) {
	const profileDir = path.join(appData, packaged ? "RecordlyDesktop" : "RecordlyDesktop-dev");
	let library = path.join(home, "Movies", packaged ? "Recordly" : "Recordly-dev");
	const config = path.join(profileDir, "library.json");
	try {
		const { root } = JSON.parse(readFileSync(config, "utf8"));
		if (typeof root !== "string" || !path.isAbsolute(root) || root.includes("\0")) {
			throw new Error("library.json 中的 root 必须是本机绝对路径");
		}
		library = path.normalize(root);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	return {
		library,
		media: path.join(library, "Media"),
		exportsDir: path.join(library, "Exports"),
		profileDir,
	};
}
