import {
	createLiveBackend,
	type LiveBackend,
	type LiveBackendEvent,
	type LiveBackendOptions,
} from './backend';
import { connect, type Api } from './rpc';

/**
 * The backend as a page calls it: in the shared worker all the app's tabs use, or in the page
 * itself where the browser has no shared workers.
 */
export function connectLiveBackend(
	options: LiveBackendOptions,
	onEvent: ( event: LiveBackendEvent ) => void
): Promise< LiveBackend > {
	if ( typeof SharedWorker === 'undefined' ) {
		return Promise.resolve( createLiveBackend( options, onEvent ) );
	}
	const worker = new SharedWorker( new URL( './worker.ts', import.meta.url ), {
		type: 'module',
		name: 'studio-live',
	} );
	return new Promise( ( resolve, reject ) => {
		worker.onerror = () => reject( new Error( 'The app’s background worker failed to start.' ) );
		worker.port.onmessage = () =>
			resolve(
				connect< LiveBackend & Api >( worker.port, ( event ) =>
					onEvent( event as LiveBackendEvent )
				)
			);
		worker.port.start();
		worker.port.postMessage( { options } );
	} );
}
