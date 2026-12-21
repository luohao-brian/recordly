import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdtemp, rm } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);

// Extract one frame from an existing MP4 without starting another render.
export function registerPng({ tool, ProjectError, resolveExport }) {
	tool(
		"export_png",
		"从已完成的 MP4 按成片时间提取原尺寸 PNG，仅返回本地路径。",
		{
			exportId: z.string().regex(/^[a-f0-9]{64}$/),
			timeMs: z.int().nonnegative(),
		},
		async ({ exportId, timeMs }) => {
			const source = await resolveExport(exportId);
			if (!source || extname(source).toLowerCase() !== ".mp4")
				throw new ProjectError("请选择已导出的 MP4。");
			const folder = dirname(source),
				temp = await mkdtemp(join(folder, ".demo-frame-"));
			const file = join(temp, "frame.png"),
				target = join(folder, "Recordly-" + randomUUID() + ".png");
			try {
				await run(
					process.env.RECORDLY_FFMPEG,
					[
						"-nostdin",
						"-v",
						"error",
						"-n",
						"-protocol_whitelist",
						"file",
						"-ss",
						String(timeMs / 1000),
						"-f",
						"mov",
						"-i",
						source,
						"-frames:v",
						"1",
						"-map_metadata",
						"-1",
						"-update",
						"1",
						file,
					],
					{ timeout: 30000 },
				);
				await link(file, target);
				return { path: target, timeMs };
			} catch {
				throw new ProjectError("无法截取该帧，请检查成片时间。");
			} finally {
				await rm(temp, { recursive: true, force: true });
			}
		},
		false,
	);
}
