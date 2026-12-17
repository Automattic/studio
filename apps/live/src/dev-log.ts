/*
 * Development only: a line about the sandbox MCP route, shown in the page's console (the backend
 * runs in a shared worker, whose console is apart), printed by the dev server and kept in
 * apps/ui/.dev-sandbox-mcp.log (apps/ui/vite.config.ts).
 */
const CHANNEL = 'studio-dev-sandbox-mcp';

export function devLog( line: string ): void {
	// eslint-disable-next-line no-console
	console.info( line );
	if ( typeof BroadcastChannel !== 'undefined' ) {
		const channel = new BroadcastChannel( CHANNEL );
		channel.postMessage( line );
		channel.close();
	}
	void fetch( '/__dev/sandbox-mcp-log', { method: 'POST', body: line } ).catch( () => undefined );
}

// In the page: shows the worker's lines in this console.
export function showDevLogInPage(): void {
	if ( typeof BroadcastChannel === 'undefined' || typeof SharedWorker === 'undefined' ) {
		return;
	}
	// eslint-disable-next-line no-console
	new BroadcastChannel( CHANNEL ).onmessage = ( { data } ) => console.info( String( data ) );
}
