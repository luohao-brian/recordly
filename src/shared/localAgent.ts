export type AgentClient =
	| "cli"
	| "claudeCode"
	| "pi"
	| "prime"
	| "dsh"
	| "opencode"
	| "codex"
	| "claude"
	| "cursor"
	| "vscode"
	| "other";
export type Scope = "read" | "edit" | "capture" | "frames" | "export" | "local";
export type AgentAction = {
	client: AgentClient;
	op: "connect" | "disconnect" | "test";
	scope: Scope;
};
export type Connection = { command: string; args: string[]; env: Record<string, string> };
export type AgentStatus = {
	needsRepair?: AgentClient[];
	clients: Partial<Record<AgentClient, Scope>>;
	error?: string;
	tested?: number;
	manual?: Connection;
	cliCommand?: string;
	captureSupported: boolean;
};
