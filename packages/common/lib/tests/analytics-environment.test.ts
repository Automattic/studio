import { afterEach, beforeEach, vi } from 'vitest';
import { isTestEnvironment } from '../analytics-environment';

beforeEach( () => {
	for ( const name of [
		'VITEST',
		'CI',
		'E2E',
		'NODE_ENV',
		'DEV_CONFIG_DIR',
		'STUDIO_EVAL_DAEMON',
	] ) {
		vi.stubEnv( name, '' );
	}
} );

afterEach( () => {
	vi.unstubAllEnvs();
} );

describe( 'isTestEnvironment', () => {
	it( 'is false for someone using Studio', () => {
		vi.stubEnv( 'NODE_ENV', 'production' );
		expect( isTestEnvironment() ).toBe( false );
	} );

	it.each( [
		[ 'VITEST', 'true' ],
		[ 'CI', 'true' ],
		[ 'E2E', 'true' ],
		[ 'NODE_ENV', 'test' ],
		[ 'NODE_ENV', 'development' ],
		[ 'DEV_CONFIG_DIR', '/tmp/studio-test' ],
		[ 'STUDIO_EVAL_DAEMON', '1' ],
	] )( 'is true when %s is %s', ( name, value ) => {
		vi.stubEnv( name, value );
		expect( isTestEnvironment() ).toBe( true );
	} );
} );
