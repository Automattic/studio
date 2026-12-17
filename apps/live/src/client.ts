import {
	createLiveBackend,
	type LiveBackend,
	type LiveBackendEvent,
	type LiveBackendOptions,
} from './backend';
import { showDevLogInPage } from './dev-log';
import { connect, type Api } from './rpc';
import { sandboxMcpEnabled } from './sandbox-mcp';

/**
 * The backend as a page calls it: in the shared worker all the app's tabs use, or in the page
 * itself where the browser has no shared workers.
 */
export function connectLiveBackend(
	options: LiveBackendOptions,
	onEvent: ( event: LiveBackendEvent ) => void
): Promise< LiveBackend > {
	if ( sandboxMcpEnabled() ) {
		showDevLogInPage();
	}
	if ( typeof SharedWorker === 'undefined' ) {
		return Promise.resolve( createLiveBackend( options, onEvent ) );
	}
	const worker = new SharedWorker( new URL( './worker.ts', import.meta.url ), {
		type: 'module',
		name: 'studio-live',
	} );
	return new Promise( ( resolve ) => {
		// A worker that can't load or reach the app's server leaves the backend to this page.
		const here = () => resolve( createLiveBackend( options, onEvent ) );
		worker.onerror = here;
		worker.port.onmessage = ( { data } ) =>
			( data as { ready: boolean } ).ready
				? resolve(
						connect< LiveBackend & Api >( worker.port, ( event ) =>
							onEvent( event as LiveBackendEvent )
						)
				  )
				: here();
		worker.port.start();
		worker.port.postMessage( { options } );
	} );
}

const TAB_LOCK = 'studio-live:tab';

/**
 * Asks before the last of the app's tabs closes while `running()`: the agent runs in the worker
 * those tabs share, which ends with them, and its turn would stop. Each tab holds a shared lock,
 * so their count is the lock's holders.
 */
export function warnBeforeLastTabCloses( running: () => boolean ) {
	let tabs = 1;
	if ( navigator.locks ) {
		void navigator.locks.request( TAB_LOCK, { mode: 'shared' }, () => new Promise( () => {} ) );
		const count = async () => {
			const { held = [] } = await navigator.locks.query();
			tabs = held.filter( ( lock ) => lock.name === TAB_LOCK ).length;
		};
		setInterval( () => void count(), 2000 );
	}
	window.addEventListener( 'beforeunload', ( event ) => {
		if ( tabs <= 1 && running() ) {
			event.preventDefault();
		}
	} );
}
