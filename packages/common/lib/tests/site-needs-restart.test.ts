import { siteNeedsRestart } from '../site-needs-restart';

describe( 'siteNeedsRestart', () => {
	it( 'returns false when no changes are provided', () => {
		expect( siteNeedsRestart( {} ) ).toBe( false );
	} );

	it( 'returns false when all changes are false', () => {
		expect(
			siteNeedsRestart( {
				domainChanged: false,
				httpsChanged: false,
				phpChanged: false,
				wpChanged: false,
				xdebugChanged: false,
			} )
		).toBe( false );
	} );

	it.each( [
		'domainChanged',
		'httpsChanged',
		'phpChanged',
		'wpChanged',
		'fileAccessChanged',
		'xdebugChanged',
		'phpWorkersChanged',
		'credentialsChanged',
		'debugLogChanged',
		'debugDisplayChanged',
		'scriptDebugChanged',
		'environmentTypeChanged',
	] as const )( 'returns true when %s is set', ( key ) => {
		expect( siteNeedsRestart( { [ key ]: true } ) ).toBe( true );
	} );

	it( 'returns true when multiple settings changed', () => {
		expect(
			siteNeedsRestart( {
				phpChanged: true,
				wpChanged: true,
			} )
		).toBe( true );
	} );

	it( 'returns true when one change is true among false values', () => {
		expect(
			siteNeedsRestart( {
				domainChanged: false,
				httpsChanged: false,
				phpChanged: true,
				wpChanged: false,
				xdebugChanged: false,
			} )
		).toBe( true );
	} );
} );
