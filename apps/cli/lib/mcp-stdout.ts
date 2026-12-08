// `studio mcp` speaks JSON-RPC over stdout, so a client drops the connection on any other line
// there. Sends the console's stdout methods to stderr when the command serves a client rather
// than a terminal.
export function keepStdoutForMcp( args: readonly string[] ): void {
	if ( args[ 0 ] !== 'mcp' || ( process.stdin.isTTY && process.stdout.isTTY ) ) {
		return;
	}
	const toStderr = console.error.bind( console );
	console.log = toStderr;
	console.info = toStderr;
	console.debug = toStderr;
}
