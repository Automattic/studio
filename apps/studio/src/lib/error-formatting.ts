/**
 * Extract a user-facing error message from process manager logs. The child process often logs
 * detailed error information to stdout before exiting. This scans log
 * lines for "Error:" prefixed entries which typically contain the root cause.
 */
export function extractErrorFromProcessManagerLogs( logs: {
	stdout?: string[];
	stderr?: string[];
} ): string | undefined {
	const lines = [ ...( logs.stdout ?? [] ), ...( logs.stderr ?? [] ) ];

	for ( let i = lines.length - 1; i >= 0; i-- ) {
		// Log lines are timestamped: "2026-05-15T08:38:04.859Z Error: ..."
		// Strip the timestamp prefix to get the raw message.
		const line = lines[ i ].replace( /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, '' ).trim();
		if ( line.startsWith( 'Error:' ) || line.startsWith( 'Error when' ) ) {
			return line;
		}
	}

	return undefined;
}
