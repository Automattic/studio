// Loaded with `node --import` into the CLI that `runCliInTerminal` starts: the browser never opens,
// and WordPress.com is a local server that accepts any token as the account below.
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const WPCOM_HOST = 'public-api.wordpress.com';

const remoteSite = ( ID, name ) => ( {
	ID,
	name,
	URL: `https://${ name.toLowerCase().replaceAll( ' ', '-' ) }.example.com`,
	is_wpcom_atomic: true,
	jetpack: true,
	is_deleted: false,
	capabilities: { manage_options: true },
	plan: {
		features: { active: [ 'studio-sync' ] },
		product_id: 1,
		product_name_short: 'Business',
		product_slug: 'business-bundle',
	},
} );

const ROUTES = {
	'/rest/v1.1/me': { ID: 1, email: 'e2e@example.com', display_name: 'E2E User' },
	'/rest/v1.2/me/sites': {
		sites: [ remoteSite( 101, 'E2E Shop' ), remoteSite( 102, 'E2E Blog' ) ],
	},
};

const server = http.createServer( ( request, response ) => {
	const body = ROUTES[ new URL( request.url, 'http://localhost' ).pathname ];
	response.writeHead( body ? 200 : 404, { 'Content-Type': 'application/json' } );
	response.end( JSON.stringify( body ?? { error: 'not_stubbed' } ) );
} );
await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
server.unref();
const { port } = server.address();

const spawn = childProcess.spawn;
childProcess.spawn = ( command, ...rest ) => {
	if ( ! [ 'open', 'xdg-open', 'PowerShell' ].includes( command ) ) {
		return spawn( command, ...rest );
	}
	const child = new EventEmitter();
	setImmediate( () => child.emit( 'exit', 0 ) );
	return child;
};

const httpsRequest = https.request;
https.request = ( options, ...rest ) => {
	if ( typeof options !== 'object' || options instanceof URL || options.host !== WPCOM_HOST ) {
		return httpsRequest( options, ...rest );
	}
	const { agent: _agent, servername: _servername, ...local } = options;
	return http.request( { ...local, protocol: 'http:', host: '127.0.0.1', port }, ...rest );
};
syncBuiltinESMExports();

const fetch = globalThis.fetch;
globalThis.fetch = ( input, init ) => {
	const url = new URL( input instanceof Request ? input.url : String( input ) );
	if ( url.host !== WPCOM_HOST ) {
		return fetch( input, init );
	}
	return fetch( `http://127.0.0.1:${ port }${ url.pathname }${ url.search }`, init );
};
