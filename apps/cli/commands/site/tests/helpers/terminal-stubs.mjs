// Loaded with `node --import` into the CLI that `runCliInTerminal` starts: the browser never opens,
// and WordPress.com accepts any token as the account below.
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';

const STUB_ACCOUNT = { ID: 1, email: 'e2e@example.com', display_name: 'E2E User' };

const BROWSER_COMMANDS = new Set( [ 'open', 'xdg-open', 'PowerShell' ] );
const spawn = childProcess.spawn;
childProcess.spawn = ( command, ...rest ) => {
	if ( ! BROWSER_COMMANDS.has( command ) ) {
		return spawn( command, ...rest );
	}
	const child = new EventEmitter();
	setImmediate( () => child.emit( 'exit', 0 ) );
	return child;
};
syncBuiltinESMExports();

const fetch = globalThis.fetch;
globalThis.fetch = ( input, init ) => {
	const url = input instanceof Request ? input.url : String( input );
	if ( url.startsWith( 'https://public-api.wordpress.com/rest/v1.1/me' ) ) {
		return Promise.resolve( Response.json( STUB_ACCOUNT ) );
	}
	return fetch( input, init );
};
