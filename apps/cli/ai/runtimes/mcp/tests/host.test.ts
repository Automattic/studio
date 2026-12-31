// @vitest-environment node
import { EventEmitter } from 'node:events';
import { CliCommandError } from '@studio/common/lib/cli-process';
import { CANCEL_SYNC_MESSAGE } from '@studio/common/lib/sync/cancel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpAgentHost } from 'cli/ai/runtimes/mcp/host';
import type { HostSite } from '@studio/agent/node';

// The CLI process a sync runs in, as the host sees it.
const child = { connected: true, send: vi.fn() };
let emitter: EventEmitter;
const execute = vi.fn( ( _args: string[] ) => [ emitter, child ] );

vi.mock( '@studio/common/lib/cli-process', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/cli-process') >() ),
	createCliRunner: () => ( { executeCliCommand: execute, killAll: vi.fn() } ),
} ) );
vi.mock( '@studio/common/lib/sync/reprint-pull', () => ( {
	usesReprintPull: ( remoteSite?: string ) => remoteSite === 'reprint.example.com',
} ) );

const failure = ( lastErrorMessage?: string ) =>
	new CliCommandError( {
		exitCode: 1,
		signal: null,
		lastErrorMessage,
		cliCommandResult: undefined,
	} );

const site = { id: 'site-1', name: 'My Blog', path: '/sites/my-blog' } as HostSite;

beforeEach( () => {
	emitter = new EventEmitter();
	vi.clearAllMocks();
} );

describe( 'a sync that studio mcp runs', () => {
	it( 'runs as a CLI command of its own and returns the site it reports', async () => {
		const progress: string[] = [];
		const pushed = mcpAgentHost.sync.push( site, 'all', 'example.com', ( message ) =>
			progress.push( message )
		);
		emitter.emit( 'data', {
			data: { action: 'upload', status: 'inprogress', message: 'Uploading…' },
		} );
		emitter.emit( 'data', {
			data: { action: 'result', value: { name: 'Live Blog', url: 'https://example.com' } },
		} );
		emitter.emit( 'success', {} );

		expect( await pushed ).toEqual( { name: 'Live Blog', url: 'https://example.com' } );
		expect( progress ).toEqual( [ 'Uploading…' ] );
		expect( execute.mock.calls[ 0 ][ 0 ] ).toEqual( [
			'push',
			'--path',
			'/sites/my-blog',
			'--remote-site',
			'example.com',
			'--options',
			'all',
		] );
	} );

	it( 'passes on the choice to overwrite live changes', async () => {
		const pushed = mcpAgentHost.sync.push( site, 'all', 'example.com', () => {}, undefined, {
			overwriteLiveChanges: true,
		} );
		emitter.emit( 'success', {} );
		await pushed;
		expect( execute.mock.calls[ 0 ][ 0 ] ).toContain( '--overwrite-live-changes' );
	} );

	it( 'asks the command to stop when the call is cancelled', async () => {
		const cancel = new AbortController();
		const pulled = mcpAgentHost.sync.pull( site, 'all', 'example.com', () => {}, cancel.signal );

		cancel.abort();
		expect( child.send ).toHaveBeenCalledWith( CANCEL_SYNC_MESSAGE );
		emitter.emit( 'failure', { error: failure() } );

		await expect( pulled ).rejects.toThrow( /cancel/i );
	} );

	it( 'fails with the error the command reported', async () => {
		const pushed = mcpAgentHost.sync.push( site, 'all', 'example.com', () => {} );
		emitter.emit( 'failure', {
			error: failure( 'Not signed in' ),
		} );

		await expect( pushed ).rejects.toThrow( 'Not signed in' );
	} );

	it( 'gives the Reprint pull its selection as flags', async () => {
		const pulled = mcpAgentHost.sync.pull( site, 'plugins', 'reprint.example.com', () => {} );
		emitter.emit( 'success', {} );

		expect( await pulled ).toBeUndefined();
		expect( execute.mock.calls[ 0 ][ 0 ].slice( 5 ) ).toEqual( [
			'--options',
			'plugins',
			'--only',
			'plugins',
			'--skip-database',
		] );
	} );
} );
