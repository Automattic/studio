import { describe, expect, it } from 'vitest';
import { getUnsupportedNodeMessage } from 'cli/lib/node-version';

describe( 'getUnsupportedNodeMessage', () => {
	it.each( [ 'v18.20.4', 'v20.19.6', 'v21.99.99' ] )( 'rejects %s below 22.0.0', ( current ) => {
		expect( getUnsupportedNodeMessage( current, '22.0.0' ) ).toContain(
			`Studio CLI requires Node.js 22.0.0 or newer. You are running ${ current }.`
		);
	} );

	it.each( [ 'v22.0.0', 'v22.18.0', 'v24.22.1' ] )( 'accepts %s for 22.0.0', ( current ) => {
		expect( getUnsupportedNodeMessage( current, '22.0.0' ) ).toBeUndefined();
	} );

	it( 'compares the minor and patch versions', () => {
		expect( getUnsupportedNodeMessage( 'v22.11.9', '22.12.0' ) ).toBeDefined();
		expect( getUnsupportedNodeMessage( 'v22.12.0', '22.12.1' ) ).toBeDefined();
		expect( getUnsupportedNodeMessage( 'v22.12.1', '22.12.1' ) ).toBeUndefined();
	} );
} );
