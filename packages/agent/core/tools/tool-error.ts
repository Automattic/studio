// What a tool throws around an error it caught. The message tells the agent what went wrong,
// and the cause keeps the first error, which says whether a bug in Studio is behind it.
export class ToolError extends Error {
	constructor(
		message: string,
		readonly cause?: unknown
	) {
		super( message );
	}
}
