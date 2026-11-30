import { EventEmitter } from 'events';
import http from 'http';
import { expect, it, vi } from 'vitest';

vi.mock( 'cli/lib/certificate-manager', () => ( { generateSiteCertificate: vi.fn() } ) );

it( 'explains Linux port permissions without recommending capabilities on the current interpreter', async () => {
	const { startProxyServers } = await import( '../proxy-server' );
	const platformDescriptor = Object.getOwnPropertyDescriptor( process, 'platform' )!;
	const error = Object.assign( new Error( 'bind permission denied' ), { code: 'EACCES' } );
	const server = Object.assign( new EventEmitter(), {
		listen: vi.fn( () => {
			queueMicrotask( () => server.emit( 'error', error ) );
		} ),
	} );
	const createServerSpy = vi.spyOn( http, 'createServer' ).mockReturnValue( server as never );
	const errorSpy = vi.spyOn( console, 'error' ).mockImplementation( () => {} );
	const signals = [ 'SIGINT', 'SIGTERM' ] as const;
	const previousListeners = signals.map( ( signal ) => process.listeners( signal ) );
	try {
		Object.defineProperty( process, 'platform', { value: 'linux', configurable: true } );
		await expect( startProxyServers() ).rejects.toBe( error );
		const output = errorSpy.mock.calls
			.flat()
			.filter( ( value ) => typeof value === 'string' )
			.join( '\n' );
		expect( output ).toContain( 'studio group' );
		expect( output ).not.toContain( 'setcap' );
		expect( output ).not.toContain( process.execPath );
	} finally {
		Object.defineProperty( process, 'platform', platformDescriptor );
		for ( const [ index, signal ] of signals.entries() ) {
			for ( const listener of process.listeners( signal ) ) {
				if ( ! previousListeners[ index ].includes( listener ) ) {
					process.removeListener( signal, listener );
				}
			}
		}
		createServerSpy.mockRestore();
		errorSpy.mockRestore();
	}
} );
