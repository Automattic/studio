import { describe, expect, it } from 'vitest';
import { buildSiteCreateArgs } from './create';

// Reads a flag's value out of the built argv (the token right after `--<name>`).
function argValue( args: string[], flag: string ): string | undefined {
	const index = args.indexOf( flag );
	return index === -1 ? undefined : args[ index + 1 ];
}

describe( 'buildSiteCreateArgs', () => {
	it( 'appends --flow-type when a flowType is provided', () => {
		const { args } = buildSiteCreateArgs( { path: '/tmp/site', flowType: 'import' } );

		expect( argValue( args, '--flow-type' ) ).toBe( 'import' );
	} );

	it( 'omits --flow-type when no flowType is provided', () => {
		const { args } = buildSiteCreateArgs( { path: '/tmp/site' } );

		expect( args ).not.toContain( '--flow-type' );
	} );

	it( 'appends --from for a static site import source', () => {
		const { args } = buildSiteCreateArgs( {
			path: '/tmp/site',
			staticImportSource: 'https://example.com',
		} );

		expect( argValue( args, '--from' ) ).toBe( 'https://example.com' );
		expect( args ).not.toContain( '--blueprint' );
	} );

	it( 'never combines --from with --blueprint', () => {
		const { args, cleanup } = buildSiteCreateArgs( {
			path: '/tmp/site',
			staticImportSource: '/projects/bakery-html',
			blueprint: { steps: [] },
		} );
		cleanup();

		expect( argValue( args, '--from' ) ).toBe( '/projects/bakery-html' );
		expect( args ).not.toContain( '--blueprint' );
	} );
} );
