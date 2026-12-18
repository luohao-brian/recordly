import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import path from "node:path";
import { app, type BrowserWindow, ipcMain, systemPreferences, type WebContents } from "electron";
import { closedCaptureStatus, prepareAgentCapture, registerCaptureReceipts } from "./agentCapture";
import { checkpoint } from "./agentCheckpoints";
import { agentConnections } from "./agentConnections";

import { getProjectsDir } from "./ipc/project/manager";
import { approveUserPath } from "./ipc/utils";
import { isTrustedRenderer, isTrustedRendererDocument } from "./trustedRenderer";
import { getHudOverlayWindow } from "./windows";

// Report the permissions of the running app. Finder and the invoking terminal can differ.
function recordingPermissions() {
	if (process.platform !== "darwin") return undefined;
	try {
		return {
			screenRecording: systemPreferences.getMediaAccessStatus("screen"),
			accessibility: systemPreferences.isTrustedAccessibilityClient(false),
		};
	} catch {
		return { screenRecording: "unknown", accessibility: null };
	}
}

export function registerEditorAgent(
	findEditor: () => BrowserWindow | null,
	createEditor: (background: boolean) => BrowserWindow | null,
	closeBackground: (editor: BrowserWindow) => boolean,
) {
	registerCaptureReceipts();
	const dir = path.join(app.getPath("userData"), "mcp");
	let pending: { id: string; sender: WebContents; socket: Socket } | undefined;
	const connections = agentConnections(dir, () => listen());
	const { socketPath } = connections;
	const mounted = new WeakSet<WebContents>();
	const hidden = new WeakMap<BrowserWindow, string>();
	ipcMain.on("agent-ready", (event) => {
		if (isTrustedRenderer(event) && event.sender === findEditor()?.webContents)
			mounted.add(event.sender);
	});
	const server = createServer((socket) => {
		socket.on("error", () => socket.destroy());
		socket.setTimeout(10000, () => socket.destroy());
		socket.on("close", () => {
			if (pending?.socket === socket) pending = undefined;
		});
		socket.setEncoding("utf8");
		let data = "";
		socket.on("data", async (part) => {
			data += part;
			if (data.length > 24 * 1024 * 1024) return socket.destroy();
			if (!data.includes("\n")) return;
			socket.pause();
			const fail = (error: string) => socket.end(JSON.stringify({ error }));
			try {
				const request = JSON.parse(data);
				const token = request.token;
				const scope = connections.scopeFor(token);
				delete request.token;
				const e = request.edit;
				const inspect =
					request.kind === "inspect" ||
					(request.kind === "edit" &&
						e?.action === "workflow" &&
						["list_checkpoints", "list_presets", "review_changes"].includes(e.op));
				const editable = scope === "edit" || scope === "local";
				const publish = scope === "export" || scope === "local";
				const permitted =
					scope &&
					(request.kind === "doctor" ||
						(request.kind === "capture" &&
							(scope === "local" || scope === "capture")) ||
						(scope !== "capture" &&
							(inspect ||
								(["open", "close_background"].includes(request.kind) &&
									scope !== "read") ||
								(request.kind === "preview" && scope === "frames") ||
								(["export", "status", "cancel"].includes(request.kind) &&
									publish) ||
								(request.kind === "edit" &&
									e &&
									(e.action === "captions" && e.op === "export"
										? publish
										: editable &&
											!["request_share", "share_status"].includes(e.op))))));
				if (!permitted) return fail("权限不足或连接已撤销");
				const library = await getProjectsDir();
				if (
					![
						"inspect",

						"edit",
						"export",
						"status",
						"cancel",
						"open",
						"close_background",
						"doctor",
						"capture",
						"preview",
					].includes(request.kind) ||
					request.root !== (await realpath(library))
				)
					return fail("资料库与当前应用不匹配");
				request.root = library;
				if (request.kind === "doctor")
					return socket.end(
						JSON.stringify({
							connected: true,
							local: true,
							library: library,

							version: app.getVersion(),
							scope,
							packaged: app.isPackaged,
							editorOpen: Boolean(findEditor()),
							editorVisible: Boolean(findEditor()?.isVisible()),
							recorderAvailable: Boolean(getHudOverlayWindow()),
							permissions: recordingPermissions(),
						}),
					);
				if (request.kind === "preview") socket.setTimeout(29000);
				if (
					request.kind === "edit" &&
					(e?.action === "timeline" || (e?.action === "batch" && e.op === "retake")) &&
					e.mediaPath
				) {
					const file = e.mediaPath;
					const stat = await lstat(file);
					if (
						!stat.isFile() ||
						stat.nlink !== 1 ||
						path.dirname(await realpath(file)) !==
							(await realpath(path.dirname(library))) ||
						!/[.](mp4|mov|webm|mp3|m4a|wav)$/i.test(file)
					)
						return fail("Invalid media file");
					approveUserPath(file);
					if (e.op === "insert_video" || e.op === "retake") socket.setTimeout(900000);
				}
				const capture = request.kind === "capture";
				let editor = capture ? getHudOverlayWindow() : findEditor();
				if (capture) {
					if (!editor && request.op === "status")
						return socket.end(JSON.stringify(closedCaptureStatus()));
					if (!editor || (request.op === "start" && !editor.isVisible()))
						return fail("请先从应用打开录制控制条。");
					if (
						!["list", "start", "status", "pause", "resume", "stop"].includes(request.op)
					)
						return fail("Unknown recording operation");
					socket.setTimeout(27000);
				}
				if (request.kind === "close_background") {
					if (!editor || editor.isVisible() || hidden.get(editor) !== token)
						return fail("No hidden editor for this client");
					if (pending || !closeBackground(editor))
						return fail("Wait for saving and exports to finish.");
					return socket.end(JSON.stringify({ closed: true }));
				}
				if (request.kind === "open") {
					if (
						typeof request.name !== "string" ||
						!/^(?!\.)[^/\\:\p{Cc}]+\.recordly$/iu.test(request.name) ||
						!(await lstat(path.join(library, request.name))).isFile()
					)
						return fail("Invalid project");
					if (editor?.isVisible() && request.background)
						return fail("Close the visible editor before starting a hidden session.");
					if (!editor) {
						editor = createEditor(request.background === true);
						if (editor && request.background) {
							hidden.set(editor, token);
							const created = editor;
							created.once("show", () => hidden.delete(created));
						}
					} else if (
						(request.background || hidden.has(editor)) &&
						hidden.get(editor) !== token
					)
						return fail("后台编辑器正由另一个客户端使用。");
					if (!editor) return fail("Finish recording or onboarding first");
					socket.setTimeout(27000);
					const target = editor.webContents;
					const deadline = Date.now() + 15000;
					while (
						!mounted.has(target) &&
						!target.isDestroyed() &&
						!socket.destroyed &&
						Date.now() < deadline
					)
						await new Promise((resolve) => setTimeout(resolve, 50));
					if (!mounted.has(target) || editor !== findEditor())
						return fail("Editor did not load");
					if (!request.background && !editor.isVisible()) editor.showInactive();
				}
				if (editor && hidden.has(editor) && hidden.get(editor) !== token)
					return fail("后台编辑器正由另一个客户端使用。");
				if (connections.scopeFor(token) !== scope) return fail("授权已撤销");
				const sender = editor?.webContents;
				if (!sender || !isTrustedRendererDocument(sender.getURL()))
					return fail("请先打开本机工程");
				if (pending || !server.listening || socket.destroyed)
					return fail("编辑器忙，请稍后再试");
				const id = randomUUID();
				if (request.kind === "export") {
					if (!["mp4", "gif", "wav", "m4a"].includes(request.format))
						return fail("Unknown export format");
					socket.setTimeout(900000);
					request.outputPath = path.join(
						app.getPath("downloads"),
						"Recordly-" + id + "." + request.format,
					);
				}
				pending = { id, sender, socket };
				if (capture) {
					const active = () => pending?.id === id && !socket.destroyed;
					try {
						await prepareAgentCapture(request, active);
					} catch (error) {
						if (active()) {
							pending = undefined;
							return fail(
								error instanceof Error ? error.message : "Capture unavailable",
							);
						}
						return;
					}
					if (!active()) return;
				}
				sender.send("agent-request", id, request);
			} catch {
				fail("Invalid editor request");
			}
		});
	});
	ipcMain.handle("agent-response", (event, id, result) => {
		if (
			!pending ||
			pending.id !== id ||
			event.sender !== pending.sender ||
			!isTrustedRenderer(event)
		)
			return;
		pending.socket.end(JSON.stringify(result));
		pending = undefined;
	});
	const listen = async () => {
		if (server.listening) return;
		await mkdir(dir, { recursive: true, mode: 0o700 });
		if (!(await lstat(dir)).isDirectory()) throw Error("Invalid agent directory");
		await chmod(dir, 0o700);
		if (process.platform !== "win32") await rm(socketPath, { force: true });
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(socketPath, () => {
				server.off("error", reject);
				resolve();
			});
		});
	};
	const ready = connections
		.init()
		.catch(() => console.error("[agent] Failed to load local connections"));
	ipcMain.handle("agent-settings", async (event, action) => {
		if (!isTrustedRenderer(event)) throw Error("Invalid renderer");
		await ready;
		return connections.settings(action);
	});
	ipcMain.handle("agent-checkpoint", (event, request) => {
		if (!isTrustedRenderer(event) || event.sender !== findEditor()?.webContents)
			throw Error("Invalid renderer");
		return checkpoint(dir, request);
	});
	app.once("before-quit", () => {
		if (server.listening) server.close();
	});
}
