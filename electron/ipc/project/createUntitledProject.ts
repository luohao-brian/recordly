import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { linkOrCopyExclusive } from "../linkOrCopyExclusive";

/** Publish a complete new project without overwriting a concurrent or existing save. */
export async function createUntitledProject(
	directory: string,
	contents: string,
	title = "Untitled Project",
) {
	if (!/^(?!\.)[^/\\:\p{Cc}]{1,75}$/u.test(title)) throw Error("Invalid project title");
	await fs.mkdir(directory, { recursive: true });
	const temporary = path.join(directory, `.recordly-new-${randomUUID()}.tmp`);
	try {
		const file = await fs.open(temporary, "wx");
		try {
			await file.writeFile(contents, "utf8");
			await file.sync();
		} finally {
			await file.close();
		}
		for (let suffix = 0; ; suffix++) {
			const target = path.join(directory, `${title}${suffix ? ` ${suffix}` : ""}.recordly`);
			try {
				await linkOrCopyExclusive(temporary, target);
				return target;
			} catch (error) {
				const { code } = error as NodeJS.ErrnoException;
				if (code === "EEXIST") continue;
				// Windows can return EPERM when the exclusive copy hits a directory.
				if (code === "EISDIR" || code === "EPERM") {
					const occupied = await fs.lstat(target).catch(() => null);
					if (occupied?.isDirectory()) continue;
				}
				throw error;
			}
		}
	} finally {
		await fs.rm(temporary, { force: true });
	}
}
