import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { runAutomationsWhenDue } from '@studio/agent/node/automations';
import { createAutomationTools } from '@studio/agent/node/tools/automations';
import { saveAutomations } from '@studio/common/sites/organization-bots';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from './fake-host';

const NOW = Date.parse( '2026-12-28T14:00:00Z' );
const WEEK = 7 * 24 * 3600;

const automation = {
	id: 'invoices',
	name: 'Overdue invoices',
	bot: 'ledger',
	chat: 'chat',
	message: 'List the overdue invoices.',
	schedule: '0 9 * * 1',
	when: 'Every Monday at 9:00',
	paused: false,
	next: NOW / 1000,
	last: null,
};

describe( 'runAutomationsWhenDue', () => {
	let directory: string;

	beforeEach( async () => {
		directory = await fs.mkdtemp( path.join( os.tmpdir(), 'automations-' ) );
		await fs.mkdir( path.join( directory, 'organization' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', directory );
		vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
		vi.useFakeTimers( { now: NOW, toFake: [ 'Date', 'setInterval', 'clearInterval' ] } );
	} );

	afterEach( async () => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
		await fs.rm( directory, { recursive: true, force: true } );
	} );

	it( 'runs each one once when it’s due and its chat is quiet', async () => {
		const busy = [ { runId: 'run', sessionId: 'busy', startedAt: NOW, phase: 'running' as const } ];
		const start = vi.fn();
		await saveAutomations( [
			automation,
			{ ...automation, id: 'later', next: automation.next + 3600 },
			{ ...automation, id: 'paused', paused: true },
			{ ...automation, id: 'waits', chat: 'busy' },
			{ ...automation, id: 'waits for another app', chat: 'elsewhere' },
		] );
		const lock = path.join( directory, 'organization', 'chat-elsewhere.lock' );
		await fs.mkdir( lock );
		// Still refreshed by the app that holds it.
		await fs.utimes( lock, automation.next + 3600, automation.next + 3600 );
		const stop = runAutomationsWhenDue( { listActiveAgentRuns: () => busy }, start );
		const check = async () => {
			vi.advanceTimersByTime( 30_000 );
			await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
			return start.mock.calls.splice( 0 ).map( ( [ run ] ) => run.automation );
		};

		expect( await check() ).toEqual( [ 'invoices' ] );
		busy.length = 0;
		expect( await check() ).toEqual( [ 'waits' ] );
		await fs.rmdir( lock );
		expect( await check() ).toEqual( [ 'waits for another app' ] );
		expect( await check() ).toEqual( [] );
		vi.stubEnv( 'STUDIO_MULTIPLAYER', '' );
		vi.setSystemTime( NOW + 3600_000 );
		expect( await check() ).toEqual( [] );
		stop();
	} );
} );

describe( 'save_automation', () => {
	const change = {
		name: automation.name,
		message: automation.message,
		schedule: automation.schedule,
		when: automation.when,
	};

	it.each( [
		[ 'saves what the user approves', 'Approve', WEEK, 1 ],
		[ 'saves nothing the user declines', 'Decline', WEEK, 0 ],
		[ 'saves nothing when nobody is there to approve it', undefined, WEEK, 0 ],
		[ 'refuses one that runs all the time', 'Approve', 60, 0 ],
	] )( '%s', async ( _, answer, every, saves ) => {
		const save = vi.fn();
		const tools = createAutomationTools(
			{
				list: async () => [],
				sources: async () => [],
				preview: async () => ( { next: [ automation.next, automation.next + every ] } ),
				save,
				pause: vi.fn(),
				delete: vi.fn(),
			},
			answer ? async ( [ { question } ] ) => ( { [ question ]: answer } ) : undefined
		);
		await bindTool( tools[ 2 ], createFakeHost() )
			.rawHandler( change as never )
			.catch( () => undefined );
		expect( save ).toHaveBeenCalledTimes( saves );
	} );

	it( 'says when a single run is, whatever the bot calls it', async () => {
		const save = vi.fn();
		const ask = vi.fn( async ( [ { question } ]: { question: string }[] ) => ( {
			[ question ]: 'Approve',
		} ) );
		const [ , , tool ] = createAutomationTools(
			{
				list: async () => [],
				sources: vi.fn(),
				preview: async () => ( { next: [ automation.next ] } ),
				save,
				pause: vi.fn(),
				delete: vi.fn(),
			},
			ask
		);
		const once = { ...change, schedule: '2026-12-28 15:00', when: 'Tomorrow' };
		await bindTool( tool, createFakeHost() ).rawHandler( once as never );
		const { when } = save.mock.calls[ 0 ][ 1 ];
		expect( when ).toMatch( /^Once: .*December 28/ );
		expect( JSON.stringify( ask.mock.calls ) ).toContain( when );
		expect( JSON.stringify( ask.mock.calls ) ).not.toMatch( /Next run|Tomorrow/ );
	} );

	it( 'says that a changed one stays paused', async () => {
		const ask = vi.fn( async ( [ { question } ]: { question: string }[] ) => ( {
			[ question ]: 'Approve',
		} ) );
		const tools = createAutomationTools(
			{
				list: async () => [ { ...automation, paused: true } ],
				sources: vi.fn(),
				preview: async () => ( { next: [ automation.next, automation.next + WEEK ], details: [] } ),
				save: vi.fn(),
				pause: vi.fn(),
				delete: vi.fn(),
			},
			ask as never
		);
		const result = await bindTool( tools[ 2 ], createFakeHost() ).rawHandler( {
			...change,
			automation: automation.id,
		} as never );
		expect( JSON.stringify( ask.mock.calls ) ).toContain( 'It stays paused until you resume it.' );
		expect( JSON.stringify( [ ask.mock.calls, result ] ) ).not.toMatch( /Next run|runs next/ );
	} );

	it( 'shows what it reads, once that can be read', async () => {
		const source = { type: 'rss', settings: { feed_url: 'https://example.com/feed/' } };
		const save = vi.fn();
		const preview = vi.fn( async () => ( {
			next: [ automation.next ],
			reads: source.settings.feed_url,
			details: [ 'Include Keywords: bread' ],
		} ) );
		const ask = vi.fn( async ( [ { question } ]: { question: string }[] ) => ( {
			[ question ]: 'Approve',
		} ) );
		const [ , , tool ] = createAutomationTools(
			{ list: async () => [], sources: vi.fn(), preview, save, pause: vi.fn(), delete: vi.fn() },
			ask
		);
		const run = () =>
			bindTool( tool, createFakeHost() ).rawHandler( { ...change, source } as never );

		await run();
		expect( JSON.stringify( ask.mock.calls ) ).toMatch( /example\.com\/feed\/.*Keywords: bread/ );
		expect( save ).toHaveBeenCalledWith( undefined, { ...change, source } );

		preview.mockRejectedValue( new Error( 'Not found' ) );
		await run().catch( () => undefined );
		expect( ask ).toHaveBeenCalledTimes( 1 );
	} );
} );
