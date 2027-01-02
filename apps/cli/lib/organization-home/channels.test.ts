import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAiSession, appendStudioEntry } from '@studio/agent/node/sessions/store';
import {
	createHydratedAiSession,
	deleteHydratedAiSession,
	listHydratedAiSessions,
	loadHydratedAiSession,
	updateHydratedAiSessionMetadata,
} from '@studio/agent/node/sessions/manage';
import { downloadFile } from '@studio/common/lib/download-file';
import {
	getOrganizationDirectory,
	getSessionsDirectory,
} from '@studio/common/lib/well-known-paths';
import { getOrganizationChannels } from '@studio/common/sites/organization-channels';
import {
	readAutomations,
	saveAutomations,
	saveOrganizationBots,
} from '@studio/common/sites/organization-bots';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import yargs from 'yargs';
import { registerMembersCommand } from 'cli/commands/ai/organization';
import { Logger } from 'cli/logger';
import {
	changeHomeChannel,
	getHomeChartMaker,
	getHomeChatMembers,
	listOrganizationBots,
	PLUGINS,
} from './index';
import { HOME_MU_PLUGIN } from './php';

vi.unmock( 'proper-lockfile' );
vi.mock( '@studio/common/lib/download-file', () => ( { downloadFile: vi.fn() } ) );
vi.mock( 'cli/lib/daemon-client', () => ( {
	connectToDaemon: vi.fn(),
	disconnectFromDaemon: vi.fn(),
	stopProcess: vi.fn(),
	isProcessRunning: vi.fn().mockResolvedValue( true ),
} ) );
vi.mock( 'cli/lib/run-wp-cli-command', () => ( {
	runWpCliCommand: vi.fn().mockResolvedValue( {
		[ Symbol.dispose ]() {},
		response: { exitCode: 0, stderrText: '', stdoutText: '' },
	} ),
} ) );

let directory: string;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-home-channels-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
} );
afterEach( async () => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	await fs.rm( directory, { recursive: true, force: true } );
} );

it( 'offers the chart the home describes, asks for a private one and removes the temporary file after reading it', async () => {
	const home = getOrganizationDirectory();
	await fs.mkdir( home, { recursive: true } );
	await fs.writeFile(
		path.join( home, 'ready.json' ),
		JSON.stringify( { plugins: PLUGINS.map( ( { sha256 } ) => sha256 ) } )
	);
	await fs.writeFile(
		path.join( home, 'server.json' ),
		JSON.stringify( { port: 12345, secret: 'test' } )
	);
	const file = path.join( directory, 'render.png' );
	const bytes = Buffer.from( 'rendered image' );
	await fs.writeFile( file, bytes );
	const chart = {
		labels: [ 'April', 'May' ],
		series: [ { values: [ 6, { value: 8, estimated: true as const } ] } ],
		table: true,
	};
	const described = { description: 'Draws a chart.', parameters: { type: 'object' } };
	const fetch = vi.fn( async ( _url: string, request: RequestInit ) => {
		const { timezone, ...input } = JSON.parse( String( request.body ) );
		expect( timezone ).toBeTypeOf( 'string' );
		if ( input.do === 'bots' ) {
			return Response.json(
				{ result: [ { id: 'studio', name: 'WordPress Studio', files: [], chart: described } ] },
				{ headers: { 'X-Studio-Organization': '1' } }
			);
		}
		expect( input ).toEqual( { do: 'render-chart', chart: { ...chart, output: 'private' } } );
		return Response.json(
			{ result: { file_paths: [ file ] } },
			{ headers: { 'X-Studio-Organization': '1' } }
		);
	} );
	vi.stubGlobal( 'fetch', fetch );
	expect( ( await getHomeChartMaker() ).described ).toBeUndefined();
	await listOrganizationBots();
	const maker = await getHomeChartMaker();
	expect( maker.described ).toEqual( described );
	expect( await maker.render( chart ) ).toEqual( bytes );
	await expect( fs.stat( file ) ).rejects.toMatchObject( { code: 'ENOENT' } );
} );

it( 'creates one default main conversation per owner without setting up WordPress', async () => {
	const root = getSessionsDirectory();
	const site = { id: 'one', name: 'My site', path: path.join( directory, 'site' ) };
	for ( const owner of [ undefined, site ] ) {
		const open = () => createHydratedAiSession( root, { site: owner, isChannelMain: true } );
		const [ main, concurrent ] = await Promise.all( [ open(), open() ] );
		expect( concurrent.id ).toBe( main.id );
		const { summary } = await loadHydratedAiSession( root, main.id );
		expect( summary.isChannelMain ).toBe( true );
		expect( summary.ownerSiteId ).toBe( owner?.id );
		expect( summary.channelId ).toBeUndefined();
		await expect(
			updateHydratedAiSessionMetadata( root, main.id, { title: 'Renamed' } )
		).rejects.toThrow();
		await expect( deleteHydratedAiSession( root, main.id ) ).rejects.toThrow();
	}
	expect( await listHydratedAiSessions( root ) ).toHaveLength( 2 );
	await expect(
		fs.stat( path.join( getOrganizationDirectory(), 'wordpress' ) )
	).rejects.toMatchObject( { code: 'ENOENT' } );
	expect( await getOrganizationChannels() ).toEqual( [] );
} );

it( 'leaves no listed channel if home setup fails', async () => {
	vi.mocked( downloadFile ).mockRejectedValue( new Error( 'Download failed' ) );
	await expect(
		changeHomeChannel( { action: 'create', name: 'Planning' }, new Logger() )
	).rejects.toThrow( 'Download failed' );
	expect( await getOrganizationChannels() ).toEqual( [] );
} );

it( 'says in Members that WordPress Studio answers in a channel when no other bot does', async () => {
	const studioIn = async ( channelId?: string ) =>
		( await getHomeChatMembers( { channelId, siteBots: [] } ) ).studio.policy.respond;
	expect( await studioIn( '2' ) ).toBe( 'fallback' );
	expect( await studioIn() ).toBe( 'always' );
} );

it( 'saves channel members without creating a chat and only looks up the channel main', async () => {
	const home = getOrganizationDirectory();
	await fs.mkdir( home, { recursive: true } );
	await saveOrganizationBots( [] );
	await fs.writeFile(
		path.join( home, 'channels.json' ),
		JSON.stringify( [ { id: '2', name: 'Planning' } ] )
	);
	const setup = createHash( 'sha256' )
		.update( JSON.stringify( [ PLUGINS, HOME_MU_PLUGIN ] ) )
		.digest( 'hex' );
	await fs.writeFile( path.join( home, 'ready.json' ), JSON.stringify( { setup } ) );
	await fs.writeFile(
		path.join( home, 'server.json' ),
		JSON.stringify( { port: 12345, secret: 'test' } )
	);
	const requests: Record< string, unknown >[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( _url: string, request: RequestInit ) => {
			requests.push( JSON.parse( String( request.body ) ) );
			return Response.json( { result: {} }, { headers: { 'X-Studio-Organization': '1' } } );
		} )
	);
	const run = ( input: object ) =>
		registerMembersCommand( yargs( [] ).option( 'path', { type: 'string', default: directory } ) )
			.exitProcess( false )
			.parseAsync( [ 'organization-members', '--input', JSON.stringify( input ) ] );
	const root = getSessionsDirectory();
	const changes = { studio: { respond: 'never' } };
	await run( { channel: '2', changes } );
	expect( requests[ 0 ] ).toMatchObject( {
		do: 'members',
		channelId: '2',
		channelScope: true,
		changes,
	} );
	expect( requests[ 0 ] ).not.toHaveProperty( 'session' );
	expect( await listHydratedAiSessions( root ) ).toEqual( [] );
	const main = await createHydratedAiSession( root, { channelId: '2', isChannelMain: true } );
	await createAiSession( root, { channelId: '2' } );
	await createAiSession( root, { channelId: '3', isChannelMain: true } );
	await run( { channel: '2' } );
	expect( requests[ 1 ] ).toMatchObject( {
		do: 'members',
		channelId: '2',
		channelScope: true,
		session: main.id,
	} );
} );

it( 'reuses the main chat and archives only the deleted channel’s chats with their messages', async () => {
	const home = getOrganizationDirectory();
	await fs.mkdir( home, { recursive: true } );
	// Existing home with both pinned plugins installed, before the MU plugin update.
	await fs.writeFile(
		path.join( home, 'ready.json' ),
		JSON.stringify( { plugins: PLUGINS.map( ( { sha256 } ) => sha256 ) } )
	);
	await fs.writeFile(
		path.join( home, 'server.json' ),
		JSON.stringify( { port: 12345, secret: 'test' } )
	);
	await fs.writeFile(
		path.join( home, 'channels.json' ),
		JSON.stringify( [ { id: '2', name: 'Planning' } ] )
	);
	let automations: { chat: string }[] = [];
	const fetch = vi.fn( async ( _url: string, request: RequestInit ) => {
		const input = JSON.parse( String( request.body ) );
		if ( input.do !== 'bots' ) expect( input ).toMatchObject( { do: 'channel', id: '2' } );
		const channels = input.action === 'rename' ? [ { id: input.id, name: input.name } ] : [];
		if ( input.action === 'delete' ) {
			automations = automations.filter( ( { chat } ) => ! input.chats?.includes( chat ) );
		}
		return Response.json(
			{ result: input.do === 'bots' ? [] : { channels, automations } },
			{ headers: { 'X-Studio-Organization': '1' } }
		);
	} );
	vi.stubGlobal( 'fetch', fetch );
	const root = getSessionsDirectory();
	const openMain = () => createHydratedAiSession( root, { channelId: '2', isChannelMain: true } );
	const [ main, concurrent ] = await Promise.all( [ openMain(), openMain() ] );
	expect( concurrent.id ).toBe( main.id );
	expect( await listHydratedAiSessions( root ) ).toEqual( [ main ] );
	expect( main ).toMatchObject( { title: 'Planning', isChannelMain: true } );
	await expect(
		updateHydratedAiSessionMetadata( root, main.id, { archived: true } )
	).rejects.toThrow();
	await expect(
		updateHydratedAiSessionMetadata( root, main.id, { title: 'Renamed' } )
	).rejects.toThrow();
	await expect( deleteHydratedAiSession( root, main.id ) ).rejects.toThrow();
	await appendStudioEntry( root, main.id, 'studio.user_prompt', {
		source: 'prompt',
		text: 'Keep this plan',
	} );
	expect( await openMain() ).toMatchObject( { id: main.id, firstPrompt: 'Keep this plan' } );

	const thread = await createAiSession( root, { channelId: '2' } );
	const other = await createAiSession( root, { channelId: '3' } );
	await appendStudioEntry( root, thread.id, 'studio.user_prompt', {
		source: 'prompt',
		text: 'Our plan',
	} );

	await changeHomeChannel( { action: 'rename', id: '2', name: 'Launch' }, new Logger() );
	expect( ( await loadHydratedAiSession( root, main.id ) ).summary.title ).toBe( 'Launch' );
	const automation = ( id: string, chat: string ) => ( {
		id,
		name: 'Reminder',
		bot: 'ledger',
		chat,
		message: 'Who is due?',
		source: null,
		reads: null,
		schedule: '0 9 * * *',
		when: 'Every day at 9',
		paused: false,
		next: 1,
		last: null,
	} );
	automations = [ automation( '7', thread.id ), automation( '8', other.id ) ];
	await saveAutomations( automations );
	// The home deletes it, but its answer doesn't arrive.
	const answer = fetch.getMockImplementation()!;
	fetch.mockImplementation( async ( url, request ) => {
		const response = await answer( url, request );
		if ( String( request.body ).includes( '"action":"delete"' ) ) throw new Error( 'Timed out' );
		return response;
	} );
	const remove = () => changeHomeChannel( { action: 'delete', id: '2' }, new Logger() );
	await expect( remove() ).rejects.toThrow();
	expect( await getOrganizationChannels() ).toEqual( [ { id: '2', name: 'Launch' } ] );
	fetch.mockImplementation( answer );
	await remove();
	expect( ( await readAutomations() ).map( ( { id } ) => id ) ).toEqual( [ '8' ] );

	const reloaded = await loadHydratedAiSession( root, thread.id );
	expect( reloaded.summary ).toMatchObject( { archived: true, firstPrompt: 'Our plan' } );
	expect( ( await loadHydratedAiSession( root, main.id ) ).summary ).toMatchObject( {
		archived: true,
		title: 'Launch',
		firstPrompt: 'Keep this plan',
	} );
	expect( ( await loadHydratedAiSession( root, other.id ) ).summary.archived ).toBeFalsy();
	expect( await getOrganizationChannels() ).toEqual( [] );
} );
