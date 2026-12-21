import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { app } from "electron";

import type {
	AgentAction,
	AgentClient,
	AgentStatus,
	Connection,
	Scope,
} from "../../src/shared/localAgent";
import { clientFiles } from "../agentClients";
import { editorEndpoint, nativeScope } from "./agentBridge";
import { getFfmpegBinaryPath } from "../ipc/ffmpeg/binary";
import { getProjectsDir } from "../ipc/project/manager";

type Grant = { hash: string; scope: Scope; connection: Connection };
type Grants = Partial<Record<AgentClient, Grant>>;
const start = "# Recordly managed MCP begin",
	end = "# Recordly managed MCP end";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const execute = promisify(execFile);
async function read(file: string) {
	try {
		if (!(await lstat(file)).isFile()) throw Error("Invalid configuration path");
		return await readFile(file, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw e;
	}
}
async function replace(file: string, original: string, next: string) {
	await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
	const temp = file + "." + randomUUID();
	try {
		await writeFile(temp, next, { flag: "wx", mode: 0o600 });
		if ((await read(file)) !== original) throw Error("Configuration changed");
		await rename(temp, file);
	} finally {
		await rm(temp, { force: true });
	}
}
class ConfigConflict extends Error {}
// The installed launcher obtains the selected grant locally. Never copy tokens into host configs.
type Launcher = { command: string; args: string[] };
function clientEntry(client: AgentClient, runner: Launcher) {
	switch (client) {
		case "vscode":
		case "prime":
			return { type: "stdio", ...runner };
		case "opencode":
			return {
				type: "local",
				command: [runner.command, ...runner.args],
				enabled: true,
				timeout: 900000,
			};
		case "pi":
			return { ...runner, timeout: 900 };
		default:
			return runner;
	}
}
export function updateConfig(
	client: AgentClient,
	original: string,
	previous: Launcher | undefined,
	next?: Launcher,
) {
	const conflict = (): never => {
		throw new ConfigConflict(
			"同名 MCP 配置已存在或文件格式不受支持。请检查配置，或选择手动接入。",
		);
	};
	if (client === "codex" || client === "dsh") {
		function block(runner: Launcher) {
			const lines =
				client === "codex"
					? [
							"[mcp_servers.recordly]",
							"command = " + JSON.stringify(runner.command),
							"args = " + JSON.stringify(runner.args),
							"tool_timeout_sec = 900",
						]
					: [
							"- insert:",
							"    - id: mcp-recordly",
							"      name: '@deepseek-ai/dsh-mcp-client'",
							"      config:",
							"        serverName: recordly",
							"        transport: stdio",
							"        command: " + JSON.stringify(runner.command),
							"        args: " + JSON.stringify(runner.args),
							"        toolCallTimeoutMs: 900000",
						];
			return [start, ...lines, end, ""].join("\n");
		}
		let text = original;
		if (previous) text = text.replace(block(previous), "");
		if (
			text.includes(start) ||
			text.includes(end) ||
			(client === "codex"
				? /\[\s*mcp_servers\s*\.\s*["']?recordly["']?\s*[.\]]/.test(text)
				: /serverName:\s*["']?recordly\b|mcp-recordly|^\s*\[\s*\]/m.test(text))
		)
			return conflict();
		if (!next) return text;
		return text + (text && !text.endsWith("\n") ? "\n" : "") + block(next);
	}
	let json;
	try {
		json = JSON.parse(original || "{}");
	} catch {
		return conflict();
	}
	const key = client === "vscode" ? "servers" : client === "opencode" ? "mcp" : "mcpServers";
	if (!json || typeof json !== "object" || Array.isArray(json)) return conflict();
	json[key] ??= {};
	const hosts = json[key];
	if (typeof hosts !== "object" || Array.isArray(hosts)) return conflict();
	if (
		"recordly" in hosts &&
		(!previous || !isDeepStrictEqual(hosts.recordly, clientEntry(client, previous)))
	)
		return conflict();
	if (next) hosts.recordly = clientEntry(client, next);
	else delete hosts.recordly;
	return JSON.stringify(json, null, 2) + "\n";
}
export function cliCommand(command: string, cli: string, dir: string, packaged: boolean) {
	const windows = process.platform === "win32";
	const quote = (value: string) => "'" + value.split("'").join(windows ? "''" : "'\\''") + "'";
	const run = [command, cli, dir].map(quote).join(" ");
	if (!packaged) return (windows ? "& " : "") + run;
	if (!windows) return "ELECTRON_RUN_AS_NODE=1 " + run;
	return (
		"& { $prior=$env:ELECTRON_RUN_AS_NODE; try { $env:ELECTRON_RUN_AS_NODE='1'; & " +
		run +
		" @args } finally { $env:ELECTRON_RUN_AS_NODE=$prior } }"
	);
}
export function agentConnections(dir: string, listen: () => Promise<void>, onChange?: () => void) {
	const socketPath = editorEndpoint(dir);
	const runtime = app.isPackaged
		? path.join(process.resourcesPath, "recordly-mcp")
		: path.join(dir, "runtime");
	const registry = path.join(dir, "clients.json");
	const home = app.getPath("home");
	const launcher = (client: AgentClient): Launcher => ({
		command:
			process.platform === "win32"
				? path.join(app.getPath("appData"), "npm", "recordly.exe")
				: path.join(home, ".local", "bin", "recordly"),
		args: ["serve", client],
	});
	const paths = clientFiles(
		home,
		app.getPath("appData"),
		app.isPackaged
			? process.env.CODEX_HOME || path.join(home, ".codex")
			: path.join(app.getAppPath(), ".codex"),
	);
	// Clients using the local launcher. Keep the existing OpenCode JSON location
	// because this installer deliberately does not rewrite JSONC files.
	const files: Record<AgentClient, string> = {
		claudeCode: paths.claudeCode,
		pi: paths.pi,
		prime: path.join(home, ".prime", "agent", "settings.json"),
		opencode: path.join(home, ".config", "opencode", "opencode.json"),
		dsh: path.join(home, ".dsh", "cordis.patch.yml"),
		codex: paths.codex,
		claude: paths.claude,
		cursor: paths.cursor,
		vscode: paths.vscode,
		other: paths.other,
		cli: paths.cli,
	};
	let grants: Grants = {};
	let changing = false;
	const captureSupported =
		process.platform === "linux" ||
		process.platform === "win32" ||
		(process.platform === "darwin" && Number(process.getSystemVersion().split(".")[0]) >= 15);
	function status(extra: Partial<AgentStatus> = {}): AgentStatus {
		return {
			captureSupported,
			clients: Object.fromEntries(Object.entries(grants).map(([k, g]) => [k, g.scope])),
			manual: grants.other?.connection,
			cliCommand: grants.cli
				? cliCommand(
						grants.cli.connection.command,
						path.join(runtime, "cli.mjs"),
						dir,
						app.isPackaged,
					)
				: undefined,
			...extra,
		};
	}
	async function configure({ client, scope, op }: AgentAction) {
		if (
			!Object.keys(files).includes(client) ||
			!nativeScope.has(scope) ||
			!["connect", "disconnect", "test"].includes(op)
		)
			throw Error("Invalid action");
		const previous = grants[client]?.connection;
		const file = files[client];
		if (file && !app.isPackaged)
			throw new ConfigConflict("开发版请使用手动接入，以免改写正式版客户端。");
		const runner = launcher(client);
		if (op === "test") {
			if (!previous) throw Error("Missing client");
			const command = app.isPackaged ? process.execPath : process.env.npm_node_execpath;
			if (
				!command ||
				previous.command !== command ||
				previous.args[0] !== path.join(runtime, "server.mjs")
			)
				throw Error("Reconnect after changing runtime");
			if (file) {
				const original = await read(file);
				if (original === updateConfig(client, original, runner))
					throw Error("Configuration changed");
			}
			const { stdout } = await execute(
				command,
				[path.join(runtime, "probe.mjs"), ...previous.args],
				{
					env: {
						APP_ROOT: "",
						VITE_PUBLIC: "",
						HOME: home,
						PATH: "/usr/bin:/bin",
						...previous.env,
					},
					timeout: 15000,
				},
			);
			const names = JSON.parse(stdout);
			if (!Array.isArray(names) || !names.length || !serverConfigured())
				throw Error("Unavailable");
			return status({ tested: names.length });
		}
		const raw = await read(registry);
		const updated = { ...grants };
		let next: Connection | undefined;
		if (op === "connect") {
			if (scope === "capture" && !captureSupported) throw Error("Unavailable");
			const command = app.isPackaged ? process.execPath : process.env.npm_node_execpath;
			if (!command) throw Error("Start with npm run dev");
			// Resolve both paths from the same user-selected recording directory.
			const projects = await getProjectsDir();
			if (!app.isPackaged)
				await execute(
					command,
					[path.join(app.getAppPath(), "services/recordly-mcp/build.mjs"), runtime],
					{ timeout: 120000 },
				);
			const token = randomUUID();
			const env: Record<string, string> = {
				RECORDLY_AGENT_DIR: dir,
				RECORDLY_AGENT_TOKEN: token,
				RECORDLY_EDITOR_SOCKET: socketPath,
				RECORDLY_FFMPEG: await getFfmpegBinaryPath(),
			};
			if (app.isPackaged) env.ELECTRON_RUN_AS_NODE = "1";
			else env.RECORDLY_DEV_EXECUTABLE = process.execPath;
			next = {
				command,
				args: [
					path.join(runtime, "server.mjs"),
					projects,
					path.dirname(projects),
					...(captureSupported ? ["--capture"] : []),
				],
				env,
			};
			updated[client] = { hash: hash(token), scope, connection: next };
			await listen();
		} else delete updated[client];
		const serialized = JSON.stringify(updated);
		if (op === "disconnect") {
			await replace(registry, raw, serialized);
			grants = updated;
			onChange?.();
		}
		if (file) {
			if (next && !(await lstat(runner.command)).isFile())
				throw new ConfigConflict("请先运行本机版安装程序，安装 Recordly 命令行启动器。");
			const original = await read(file);
			const content = updateConfig(client, original, previous && runner, next && runner);
			if (original !== content && (next || original)) await replace(file, original, content);
			if (next) {
				try {
					await replace(registry, raw, serialized);
				} catch (error) {
					await replace(file, content, original);
					throw error;
				}
			}
		}
		if (op === "connect") {
			if (!file) await replace(registry, raw, serialized);
			grants = updated;
			onChange?.();
		}
		return status();
	}
	function serverConfigured() {
		return Object.keys(grants).length > 0;
	}
	async function init() {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		grants = JSON.parse((await read(registry)) || "{}");
		if (serverConfigured()) await listen();
	}
	async function settings(action?: AgentAction) {
		if (!action || changing) return status();
		changing = true;
		try {
			return await configure(action);
		} catch (e) {
			return status({
				error:
					e instanceof ConfigConflict
						? e.message
						: "无法配置或测试连接，请检查文件权限和应用安装路径。",
			});
		} finally {
			changing = false;
		}
	}
	return {
		init,
		settings,
		socketPath,
		scopeFor: (token: string) =>
			Object.values(grants).find((g) => g.hash === hash(token))?.scope,
	};
}
