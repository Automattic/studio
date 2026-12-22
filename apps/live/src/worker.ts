import './worker-scope';
import { captureException } from '@studio/common/lib/error-reporting';
import { createLiveBackend, type LiveBackend, type LiveBackendOptions } from './backend';
import { setupWorkerErrorReporting } from './error-reporting';
import { serve, type Api } from './rpc';

setupWorkerErrorReporting();

// The shared worker every tab of the app connects to. The first tab's message configures the
// backend; each tab then calls it over its port and hears its events.
interface SharedWorkerScope {
	onconnect: ( ( event: MessageEvent ) => void ) | null;
}

const ports = new Set< MessagePort >();
let backend: LiveBackend | undefined;
// Some browsers keep a shared worker from servers on this computer, where the app runs in
// development: the page then runs the backend itself.
let reachable: Promise< boolean > | undefined;

( self as unknown as SharedWorkerScope ).onconnect = ( { ports: [ port ] } ) => {
	port.onmessage = async ( { data } ) => {
		reachable ??= fetch( '/api/settings', { method: 'HEAD' } ).then(
			() => true,
			() => false
		);
		if ( ! ( await reachable ) ) {
			port.postMessage( { ready: false } );
			return;
		}
		ports.add( port );
		backend ??= createLiveBackend( ( data as { options: LiveBackendOptions } ).options, ( event ) =>
			ports.forEach( ( open ) => open.postMessage( { event } ) )
		);
		serve( backend as unknown as Api, port, captureException );
		port.postMessage( { ready: true } );
	};
	port.start();
};
