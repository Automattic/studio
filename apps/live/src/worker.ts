import { createLiveBackend, type LiveBackend, type LiveBackendOptions } from './backend';
import { serve, type Api } from './rpc';

// The shared worker every tab of the app connects to. The first tab's message configures the
// backend; each tab then calls it over its port and hears its events.
interface SharedWorkerScope {
	onconnect: ( ( event: MessageEvent ) => void ) | null;
}

const ports = new Set< MessagePort >();
let backend: LiveBackend | undefined;

( self as unknown as SharedWorkerScope ).onconnect = ( { ports: [ port ] } ) => {
	ports.add( port );
	port.onmessage = ( { data } ) => {
		backend ??= createLiveBackend( ( data as { options: LiveBackendOptions } ).options, ( event ) =>
			ports.forEach( ( open ) => open.postMessage( { event } ) )
		);
		serve( backend as unknown as Api, port );
		port.postMessage( { ready: true } );
	};
	port.start();
};
