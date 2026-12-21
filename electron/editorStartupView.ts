/** Resolve the destination before renderer code or project hydration runs. */
export function resolveEditorStartupView({
	projectPath,
	videoPath,
	recordingVideoPath,
	devInput,
	smokeExport,
	localBuild,
}: {
	projectPath?: string | null;
	videoPath?: string | null;
	recordingVideoPath?: string | null;
	devInput?: string;
	smokeExport?: boolean;
	localBuild?: boolean;
}): "home" | "editor" {
	// The standalone Home screen has no editor agent to receive MCP open_project.
	if (localBuild) return "editor";
	return projectPath || videoPath || recordingVideoPath || devInput || smokeExport
		? "editor"
		: "home";
}
