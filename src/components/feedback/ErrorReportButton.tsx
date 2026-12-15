import type { reportError } from "@/lib/feedback/errorReporting";
type ErrorReportButtonProps = {
	error: string;
	context?: string;
	format?: "mp4" | "gif" | "unknown";
	compact?: boolean;
	prepareReport?: Parameters<typeof reportError>[3];
};

export function ErrorReportButton(_props: ErrorReportButtonProps) {
	return null;
}
