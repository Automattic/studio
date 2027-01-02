import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createSiteTestTools } from '@studio/agent/node/tools/site-test';
import { createFakeHost, fakeSite } from './fake-host';

const PAGE = { ok: true, url: `${ fakeSite.url }/wp-admin/`, title: 'Dashboard', text: 'Hello' };

// The WP Codebox commands the tools run, answered by name.
function setup( answers: Record< string, unknown > = {} ) {
	const run = vi.fn(
		async ( [ command ]: string[] ) =>
			( {
				open: { status: 'open' },
				act: PAGE,
				close: { status: 'closed' },
				...answers,
			} )[ command ] as Record< string, unknown >
	);
	const host = createFakeHost();
	const tools = createSiteTestTools( run );
	const call = async ( name: string, args: Record< string, unknown > ) => {
		const result = await tools
			.find( ( tool ) => tool.name === name )!
			.handler( args as never, { host, onProgress: vi.fn() } );
		return result.content.map( ( part ) => ( 'text' in part ? part.text : '' ) ).join( '\n' );
	};
	const open = async ( args: Record< string, unknown > = {} ) =>
		( await call( 'site_test_open', { nameOrPath: 'My Site', ...args } ) ).match(
			/test-[0-9a-f]{12}/
		)![ 0 ];
	const argsOf = ( command: string ) =>
		run.mock.calls.find( ( [ args ] ) => args[ 0 ] === command )![ 0 ];
	return { run, host, call, open, argsOf };
}

// Tests that stay open leave their files in the temporary folder.
let temporary: string;
beforeEach( () => {
	temporary = mkdtempSync( path.join( os.tmpdir(), 'site-test-' ) );
	vi.spyOn( os, 'tmpdir' ).mockReturnValue( temporary );
} );
afterEach( () => {
	vi.restoreAllMocks();
	rmSync( temporary, { recursive: true, force: true } );
} );

describe( 'site test tools', () => {
	it( 'are offered only while testing tools are on, for a local site', () => {
		const off = createFakeHost();
		const on = { ...off, browserSession: () => vi.fn() };
		const offered = ( tools: Array< { name: string } > ) =>
			tools.map( ( tool ) => tool.name ).filter( ( name ) => name.startsWith( 'site_test_' ) );
		const all = [ 'site_test_open', 'site_test_act', 'site_test_close' ];
		const options = { tracks: {} as never };

		expect( offered( resolveConversationTools( on, options ) ) ).toEqual( all );
		expect( offered( resolveExternalTools( on ) ) ).toEqual( all );
		expect( offered( resolveConversationTools( off, options ) ) ).toEqual( [] );
		expect( offered( resolveExternalTools( off ) ) ).toEqual( [] );
		expect(
			offered( resolveConversationTools( on, { ...options, liveSite: {} as never } ) )
		).toEqual( [] );
	} );

	it.each( [
		[ 'the administrator', {}, /^\/studio-auto-login\?/ ],
		[ 'a visitor', { signedIn: false }, /^\/wp-includes\// ],
	] )( 'opens the page as %s, in a step it reports', async ( _who, args, url ) => {
		const { open, argsOf } = setup();
		await open( { path: '/wp-admin/', ...args } );
		const opened = argsOf( 'open' );
		expect( opened[ opened.indexOf( '--url' ) + 1 ] ).toMatch( url );
		expect( argsOf( 'act' ).join( ' ' ) ).toContain( '"url":"/wp-admin/"' );
	} );

	it( 'trusts the certificate of an HTTPS site', async () => {
		const { host, open, argsOf } = setup();
		host.sites.certificate = async () => '/certificates/my-site.local.crt';
		await open();
		expect( argsOf( 'open' ).join( ' ' ) ).toContain(
			'--site-certificate /certificates/my-site.local.crt'
		);
	} );

	it( 'says what the server answered to a failed request', async () => {
		const request = { method: 'POST', url: `${ fakeSite.url }/wp-json/x`, status: 500 };
		const { call, open } = setup( {
			act: { ...PAGE, failed_requests: [ request ] },
			network: {
				next_seq: 9,
				records: [ { type: 'response', ...request, responseTextPreview: 'No room left.' } ],
			},
		} );
		const steps = [ { kind: 'click', role: 'button', name: 'Save' } ];
		expect( await call( 'site_test_act', { test: await open(), steps } ) ).toContain(
			'"answer":"No room left."'
		);
	} );

	it( 'reports the page when a step fails, and fails when the test is gone', async () => {
		const failed = { ...PAGE, ok: false, error: { message: 'No button named Save.' } };
		const { call, open } = setup( { act: failed } );
		const steps = [ { kind: 'click', role: 'button', name: 'Save' } ];
		const report = await call( 'site_test_act', { test: await open(), steps } );
		expect( report ).toContain( '"passed":false' );
		expect( report ).toContain( 'No button named Save.' );

		const gone = setup();
		const test = await gone.open();
		gone.run.mockResolvedValue( { status: 'error', error: { message: 'Closed.' } } );
		await expect( gone.call( 'site_test_act', { test, steps } ) ).rejects.toThrow(
			/could not run: Closed/
		);
	} );

	it( 'closes the browser when the site does not open', async () => {
		const { open, argsOf } = setup( { open: { status: 'failed', error: { message: 'No.' } } } );
		await expect( open() ).rejects.toThrow( 'The test did not start: No.' );
		expect( argsOf( 'close' ) ).toBeDefined();
	} );

	it( 'takes only ids it made', async () => {
		await expect( setup().call( 'site_test_close', { test: '../../x' } ) ).rejects.toThrow(
			/is not a test/
		);
	} );
} );
