// On Linux and Windows the HUD owns the native recorder. Use its validated
// opaque window ID, never substitute an entire display or a different source.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { ffmpeg, metadata } from "./inspection.mjs";

export function registerDesktopWindows({
	tool,
	send,
	title,
	create,
	read,
	media,
	ProjectError,
	input = process.stdin,
}) {
	const call = (op, args = {}) => send({ kind: "capture", op, ...args });
	const windows = async () => (await call("list")).sources.filter((s) => s.kind === "window");
	const recordingId = z.string().uuid();
	const foreground = z.literal(false).default(false);
	let active,
		starting = false,
		ended = false;
	const status = (id) => call("status", id ? { recordingId: id } : {});

	async function finish(receipt, projectTitle) {
		const file = receipt.fileName;
		if (!/^(?!\.)[^/\\:\p{Cc}]+\.(mp4|webm|mkv|mov)$/iu.test(file))
			throw new ProjectError("无效的录制回执。");
		const videoPath = join(media, file);
		const { log } = await ffmpeg(
			{ path: videoPath, stat: await lstat(videoPath) },
			["-map", "0:v:0", "-t", "0", "-c", "copy", "-f", "null", "-"],
			ProjectError,
		);
		const info = metadata(log);
		if (!info.width || !info.durationMs) throw new ProjectError("无法确认录制的画面和时长。");
		let project;
		if (receipt.projectName) {
			const saved = await read(receipt.projectName);
			if (saved.project.videoPath !== videoPath)
				throw new ProjectError("工程与录制回执不匹配。");
			project = { name: receipt.projectName, revision: saved.revision };
		} else {
			project = await create(videoPath, info.durationMs, projectTitle);
		}
		return { ...receipt, ...info, ...project, videoPath, state: "completed" };
	}

	async function stop(session) {
		const id = session.id;
		const deadline = Date.now() + 45000;
		let requested = false;
		while (Date.now() < deadline) {
			const state = await status(id);
			if (state.completed?.recordingId === id) {
				if (state.completed.projectName) return finish(state.completed, session.title);
				// Wait for the editor's atomic first save, including its generated zooms.
				await delay(300);
				continue;
			}
			if (state.recordingId !== id)
				throw new ProjectError("录制编号已改变，未停止其他录制。");
			if (!requested && ["recording", "paused"].includes(state.status)) {
				await call("stop", { recordingId: id });
				requested = true;
			}
			await delay(300);
		}
		throw new ProjectError("录制尚未完成，请核对桌面状态和最近一次回执。");
	}
	function collect(session) {
		session.result ??= stop(session).finally(() => {
			if (active === session) active = undefined;
		});
		return session.result;
	}
	input.once("end", () => {
		ended = true;
		if (active) void collect(active).catch(() => {});
	});

	tool(
		"list_windows",
		"List foreground windows.",
		{
			application: z.string().trim().min(1).max(100),
			background: foreground,
		},
		async ({ application }) =>
			(await windows())
				.filter((s) => s.name.toLowerCase().includes(application.toLowerCase()))
				.map((s) => ({ id: s.sourceId, title: s.name, background: false })),
	);
	tool(
		"start_recording",
		"Record a selected native window.",
		{
			id: z.string().regex(/^[0-9a-f]{64}$/),
			title: title.refine(
				(t) =>
					!/[<>"|?*]|[. ]$/.test(t) &&
					!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(t),
				"请使用合法的工程文件名",
			),
			background: foreground,
			maxSeconds: z.int().min(2).max(300).default(60),
			microphone: z.boolean().default(false),
			systemAudio: z.boolean().default(false),
			webcam: z.literal(false).default(false),
		},
		async ({ id, title, maxSeconds, microphone, systemAudio, webcam }) => {
			if (active || starting || ended) throw new ProjectError("请先结束本次会话的录制。");
			starting = true;
			try {
				if (!(await windows()).some((s) => s.sourceId === id))
					throw new ProjectError("窗口已变化，请重新列出窗口。");
				if (ended) throw new ProjectError("客户端已断开。");
				const reply = await call("start", {
					sourceId: id,
					projectTitle: title,
					microphone,
					systemAudio,
					webcam,
					maxSeconds,
				});
				const session = { id: recordingId.parse(reply.recordingId), title };
				active = session;
				const deadline = Date.now() + 30000;
				while (!ended && Date.now() < deadline) {
					const s = await status();
					if (s.recordingId === session.id && s.status === "recording")
						return {
							recordingId: session.id,
							recording: true,
							maxSeconds,
							microphone,
							systemAudio,
							webcam,
						};
					if (s.recordingId !== session.id || s.status !== "starting") break;
					await delay(200);
				}
				throw new ProjectError("控制条未进入录制状态，请核对目标窗口及权限。");
			} catch (e) {
				if (active) void collect(active).catch(() => {});
				throw e;
			} finally {
				starting = false;
			}
		},
		false,
	);
	tool(
		"recording_status",
		"Read the active or latest recording.",
		{ recordingId: recordingId.optional() },
		async ({ recordingId: id }) => {
			const s = await status(id);
			if (id && s.completed?.recordingId === id)
				return { ...s.completed, state: "recoverable" };
			if (id && s.recordingId !== id) throw new ProjectError("当前没有匹配的录制。");
			return { ...s, state: s.status };
		},
	);
	tool(
		"stop_recording",
		"Finish this session.",
		{ recordingId: recordingId.optional() },
		async ({ recordingId: id }) => {
			if (!active || (id && active.id !== id))
				throw new ProjectError("本次会话没有匹配的录制。");
			return collect(active);
		},
		false,
	);
	tool(
		"recover_recording",
		"Recover a completed native take by ID.",
		{ recordingId, title },
		async ({ recordingId: id, title }) => {
			const s = await status(id);
			if (s.completed?.recordingId !== id)
				throw new ProjectError("找不到对应录制编号的回执。");
			return finish(s.completed, title);
		},
		false,
	);
}
