import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { AgentAction, AgentClient, AgentStatus, Scope } from "@/shared/editorAgent";
import { SettingsRow } from "../SettingsRow";

const clients = {
	codex: import.meta.env.DEV ? "Codex (workspace)" : "Codex",
	claudeCode: "Claude Code",
	dsh: "DSH",
	pi: "Pi",
	opencode: "OpenCode / Rune",
	prime: "Prime Agent",
	claude: "Claude Desktop",
	cursor: "Cursor",
	vscode: "VS Code",
	cli: "本机命令行",
	other: "其他客户端（手动 JSON）",
};
const scopes = {
	read: "只读 · 工程结构",
	edit: "编辑 · 含字幕正文",
	capture: "仅录制",
	local: "本地工作流 · 读写、录制、导出",
	frames: "取图 · 允许图片传给客户端",
	export: "仅导出与检查",
};
export function AgentSettings() {
	const [state, setState] = useState<AgentStatus>();
	const [client, setClient] = useState<AgentClient>("cli");
	const [choice, setChoice] = useState<Scope>();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	const configure = window.electronAPI?.agentSettings;
	useEffect(() => {
		void configure?.()
			.then(setState)
			.catch(() => setState(undefined));
	}, [configure]);
	if (!configure || !state) return null;
	const active = state.clients[client];
	const scope = choice ?? active ?? "read";
	async function apply(op: AgentAction["op"]) {
		setBusy(true);
		try {
			const result = await configure!({ op, client, scope });
			setState(result);
			setNotice(
				result.error ??
					(result.tested
						? `服务就绪，已发现 ${result.tested} 个工具。`
						: op === "disconnect"
							? "已撤销授权。"
							: "已保存，请重新启动客户端。"),
			);
			setChoice(undefined);
		} catch {
			setNotice("无法更新连接。");
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="settings-group">
			<SettingsRow
				title="本机客户端与权限"
				stacked
				descriptionInline
				description={notice || "仅限本机项目。取图需单独授权。"}
			>
				<div className="flex flex-wrap gap-2">
					<select
						className="rounded-md border bg-background px-2 text-xs"
						aria-label="MCP 客户端"
						value={client}
						disabled={busy}
						onChange={(e) => {
							setClient(e.target.value as AgentClient);
							setNotice("");
							setChoice(undefined);
						}}
					>
						{Object.entries(clients).map(([id, label]) => (
							<option key={id} value={id}>
								{label}
								{state.clients[id as AgentClient] ? " · 已连接" : ""}
							</option>
						))}
					</select>
					<select
						className="rounded-md border bg-background px-2 text-xs"
						aria-label="权限"
						disabled={busy}
						value={scope}
						onChange={(e) => {
							setChoice(e.target.value as Scope);
							setNotice("");
						}}
					>
						{Object.entries(scopes)
							.filter(([key]) => key !== "capture" || state.captureSupported)
							.map(([key, label]) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
					</select>
					{active !== scope && (
						<Button
							size="sm"
							variant="outline"
							disabled={busy}
							onClick={() => apply("connect")}
						>
							{active ? "更新授权" : "授权连接"}
						</Button>
					)}
					{active && (
						<>
							{client === "cli" && state.cliCommand && (
								<Button
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={async () => {
										const result = await window.electronAPI
											.writeClipboardText(state.cliCommand + " doctor")
											.catch(() => ({ success: false }));
										setNotice(
											result.success
												? "已复制诊断命令。可用 list、describe 和 call 查看或调用工具。"
												: "复制失败。",
										);
									}}
								>
									复制命令
								</Button>
							)}
							{client === "other" && state.manual && (
								<Button
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={async () => {
										const result = await window.electronAPI
											.writeClipboardText(
												JSON.stringify(
													{ mcpServers: { recordly: state.manual } },
													null,
													2,
												),
											)
											.catch(() => ({ success: false }));
										setNotice(
											result.success
												? "已复制配置，请妥善保管令牌。"
												: "复制失败。",
										);
									}}
								>
									复制私有配置
								</Button>
							)}
							<Button
								size="sm"
								variant="outline"
								disabled={busy}
								onClick={() => apply("test")}
							>
								测试连接
							</Button>
							<Button
								size="sm"
								variant="outline"
								disabled={busy}
								onClick={() => apply("disconnect")}
							>
								撤销授权
							</Button>
						</>
					)}
				</div>
			</SettingsRow>
		</div>
	);
}
