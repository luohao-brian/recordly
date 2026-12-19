import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { verifyInstalledGrants } from "./authorization.mjs";

async function readArgs(input = "{}") {
	if (input !== "-") return input;
	let value = "";
	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) {
		value += chunk;
		if (value.length > 24 * 1024 * 1024) throw Error("输入内容过大");
	}
	return value;
}

// Use a dedicated revocable grant. Keep the token out of shell history and process arguments.
async function main([directory, command = "doctor", ...args]) {
	if (!directory || directory === "--help" || command === "--help") {
		console.log(
			"Recordly · 本机命令行\nrecordly doctor（诊断） | list（列出工具） | describe 工具 | call 工具 [JSON 或 - 从标准输入读取] | record 秒数 JSON（指定窗口，仅 macOS 支持后台） | serve [客户端]（stdio MCP）",
		);
		return;
	}
	if (command === "--version") return console.log("Recordly 2.0.0");
	const server = join(import.meta.dirname, "server.mjs");
	if (command === "--verify-upgrade") {
		// Never pass a parser error or registry contents through to installation logs.
		if (
			directory !== args[0] ||
			!(await verifyInstalledGrants(directory, server).catch(() => false))
		)
			throw Error("新版无法沿用当前用户的客户端授权，已停止升级。");
		return console.log("Recordly grants OK");
	}
	const grants = JSON.parse(await readFile(join(directory, "clients.json"), "utf8"));
	const clientId = command === "serve" ? (args[0] ?? "cli") : "cli";
	const connection = Object.hasOwn(grants, clientId) ? grants[clientId]?.connection : null;
	if (!connection) throw Error("请先在 Recordly → 设置 → Agent 接入中连接相应的客户端。");
	if (
		connection.args[0] !== server ||
		connection.command !== process.execPath ||
		dirname(connection.args[0]) !== import.meta.dirname
	)
		throw Error("当前应用路径与授权记录不一致，请核对本机版安装位置。");
	const env = { ...process.env, ...connection.env };
	if (command === "serve") {
		Object.assign(process.env, connection.env);
		process.argv = [process.execPath, ...connection.args];
		await import("./server.mjs");
		return;
	}
	const client = new Client({ name: "recordly-cli", version: "1.0.0" });
	try {
		await client.connect(
			new StdioClientTransport({ command: process.execPath, args: connection.args, env }),
		);
		const { tools } = await client.listTools();
		if (command === "list") return console.log(tools.map((t) => t.name).join("\n"));
		if (command === "record") {
			const seconds = Number(args[0]);
			if (
				!Number.isInteger(seconds) ||
				seconds < 1 ||
				seconds > 298 ||
				!tools.some((t) => t.name === "start_recording")
			)
				throw Error("请授权录制并指定 1 到 298 秒。");
			const input = JSON.parse(await readArgs(args[1]));
			if (process.platform !== "darwin" && input.background === true)
				throw Error("此平台只能录制前台窗口，请保持目标无遮挡。");
			const start = await client.callTool({
				name: "start_recording",
				arguments: {
					...input,
					background: input.background ?? process.platform === "darwin",
					maxSeconds: seconds + 2,
				},
			});
			if (start.isError) throw Error(start.content[0].text);
			const { recordingId } = JSON.parse(start.content[0].text);
			await new Promise((done) => {
				const finish = () => {
					clearTimeout(timer);
					process.off("SIGINT", finish);
					process.off("SIGTERM", finish);
					done();
				};
				const timer = setTimeout(finish, seconds * 1000);
				process.once("SIGINT", finish);
				process.once("SIGTERM", finish);
			});
			const end = await client.callTool({
				name: "stop_recording",
				arguments: { recordingId },
			});
			if (end.isError) throw Error(end.content[0].text);
			return console.log(end.content[0].text);
		}
		const name = command === "doctor" ? "doctor" : args[0];
		if (command === "call" && ["start_recording", "stop_recording"].includes(name))
			throw Error("单次命令请使用 record 秒数 JSON 或 start_native_recording。");
		const tool = tools.find((t) => t.name === name);
		if (!tool) throw Error("未授权或未知的工具。请运行 recordly list 查看权限。");
		if (command === "describe") return console.log(JSON.stringify(tool, null, 2));
		if (!["doctor", "call"].includes(command)) throw Error("未知命令，使用 --help 查看帮助。");
		const input = command === "doctor" ? "{}" : (args[1] ?? "{}");
		const value = await readArgs(input);
		const result = await client.callTool({ name, arguments: JSON.parse(value) }, undefined, {
			timeout: 900000,
		});
		if (result.isError) process.exitCode = 1;
		const [first] = result.content;
		console.log(
			result.content.length === 1 && first.type === "text"
				? first.text
				: JSON.stringify(result.content),
		);
	} finally {
		await client.close();
	}
}
main(process.argv.slice(2)).catch((error) => {
	console.error(
		error.code === "ENOENT"
			? "未配置命令行。请在 Recordly → 设置 → Agent 接入中连接。"
			: error.message,
	);
	process.exitCode = 1;
});
