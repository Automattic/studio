import { randomUUID } from 'node:crypto';
import type { BrowserCookieJar } from '@studio/agent/node';
import type {
	BrowserCookiesChildMessage,
	BrowserCookiesParentMessage,
} from '@studio/agent/protocol/browser-cookies';

// An app that does not answer, such as one older than this CLI, leaves the
// agent's browser without cookies rather than stuck.
const REPLY_TIMEOUT_MS = 3000;

function send( message: BrowserCookiesChildMessage ): void {
	process.send?.( message );
}

/**
 * The cookies of the app that forked this process, asked for over the Node
 * IPC channel.
 */
export function createIpcBrowserCookieJar(): BrowserCookieJar {
	return {
		get: () =>
			new Promise( ( resolve ) => {
				const id = randomUUID();
				const finish = ( cookies: BrowserCookiesParentMessage[ 'cookies' ] ) => {
					clearTimeout( timer );
					process.off( 'message', onMessage );
					resolve( cookies );
				};
				const onMessage = ( message: unknown ) => {
					const reply = message as Partial< BrowserCookiesParentMessage > | null;
					if ( reply?.type === 'browser-cookies' && reply.id === id ) {
						finish( Array.isArray( reply.cookies ) ? reply.cookies : [] );
					}
				};
				const timer = setTimeout( () => finish( [] ), REPLY_TIMEOUT_MS );
				timer.unref();
				process.on( 'message', onMessage );
				send( { type: 'browser-cookies.get', id } );
			} ),
		update: ( { set, removed } ) => send( { type: 'browser-cookies.update', set, removed } ),
	};
}
