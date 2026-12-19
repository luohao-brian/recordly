// Use the most recent complete marker. A warm start may already have paused
// and resumed. Ignore older helpers and stale output from a failed startup.
export function macVideoOrigin(output: string, nowMs: number) {
	const lines = output.split("\n");
	for (let index = lines.length - 2; index >= 0; index--) {
		const match = /^VIDEO_ORIGIN_MS:(\d+)\r?$/.exec(lines[index]);
		if (!match) continue;
		const origin = Number(match[1]);
		if (origin > 0 && origin <= nowMs && nowMs - origin <= 60_000) return origin;
		break;
	}
	return undefined;
}
