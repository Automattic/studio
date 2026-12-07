import type { BrowserCookieJar } from '@studio/agent/node';
import type { BrowserCookie } from '@studio/agent/protocol/browser-cookies';

// The agent asks once per process. A parent that doesn't answer leaves its
// browser without cookies rather than stuck.
const REPLY_TIMEOUT_MS = 3000;

// The cookies of the app that forked this process, over the Node IPC channel.
export function createIpcBrowserCookieJar(): BrowserCookieJar {
	return {
		get: () =>
			new Promise< BrowserCookie[] >( ( resolve ) => {
				const finish = ( cookies: BrowserCookie[] ) => {
					clearTimeout( timer );
					process.off( 'message', onMessage );
					resolve( cookies );
				};
				const onMessage = ( message: { type?: string; cookies?: BrowserCookie[] } ) => {
					if ( message?.type === 'browser-cookies' ) finish( message.cookies ?? [] );
				};
				const timer = setTimeout( () => finish( [] ), REPLY_TIMEOUT_MS ).unref();
				process.on( 'message', onMessage );
				process.send?.( { type: 'browser-cookies.get' } );
			} ),
		update: ( changes ) => process.send?.( { type: 'browser-cookies.update', ...changes } ),
	};
}
