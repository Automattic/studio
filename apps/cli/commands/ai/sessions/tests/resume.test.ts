import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadAiSession } from '@studio/agent/node/sessions/store';
import { isChatHeld } from '@studio/common/sites/organization-bots';
import { vi, type Mock } from 'vitest';
import { runCommand as runAiCommand } from 'cli/commands/ai';
import { runCommand } from '../resume';

vi.unmock( 'proper-lockfile' );
vi.mock( '@studio/agent/node/sessions/store', () => ( {
	loadAiSession: vi.fn(),
	listAiSessions: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/well-known-paths') >() ),
	getSessionsDirectory: vi.fn(),
} ) );
vi.mock( 'cli/ai/ui', () => ( { AiChatUI: class AiChatUI {} } ) );
vi.mock( 'cli/commands/ai', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/commands/ai/sessions/helpers', () => ( { chooseSessionForAction: vi.fn() } ) );

function siteSelectedEntry( data: Record< string, unknown > ) {
	return {
		type: 'custom',
		customType: 'studio.site_selected',
		id: 'e1',
		parentId: null,
		timestamp: '2024-01-01T00:00:00Z',
		data,
	};
}

it( 'says that the chat is busy for as long as its turn runs', async () => {
	const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-resume-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
	try {
		await fs.mkdir( path.join( directory, 'organization' ) );
		( loadAiSession as Mock ).mockResolvedValue( { summary: { id: 'session-1' }, entries: [] } );
		let during: boolean | undefined;
		( runAiCommand as Mock ).mockImplementationOnce( async () => {
			during = await isChatHeld( 'session-1' );
		} );
		await runCommand( 'session-1', { json: true, message: 'hello' } );
		expect( [ during, await isChatHeld( 'session-1' ) ] ).toEqual( [ true, false ] );
	} finally {
		vi.unstubAllEnvs();
		await fs.rm( directory, { recursive: true, force: true } );
	}
} );

describe( 'sessions resume — active site hydration (JSON mode)', () => {
	beforeEach( () => {
		vi.clearAllMocks();
	} );

	it( 'passes the local site resolved from the event log through to the ai command', async () => {
		( loadAiSession as Mock ).mockResolvedValue( {
			summary: { id: 'session-1' },
			entries: [ siteSelectedEntry( { siteName: 'My Site', sitePath: '/sites/my-site' } ) ],
		} );

		await runCommand( 'session-1', { json: true, message: 'hello' } );

		expect( runAiCommand ).toHaveBeenCalledWith(
			expect.objectContaining( {
				activeSite: expect.objectContaining( {
					name: 'My Site',
					path: '/sites/my-site',
					remoteSite: undefined,
				} ),
			} )
		);
	} );

	it( 'passes validated visual annotations from an input payload', async () => {
		( loadAiSession as Mock ).mockResolvedValue( { summary: { id: 'session-1' }, entries: [] } );
		const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-annotations-' ) );
		const inputPayloadPath = path.join( directory, 'input.json' );
		await fs.writeFile(
			inputPayloadPath,
			JSON.stringify( {
				prompt: 'Update the selected heading',
				turnId: '102fe369-58e2-4e3f-aa19-07151756f6d8',
				displayMessage: '1 annotation submitted',
				reply: { sessionId: 'source', entryId: 'message', excerpt: 'Existing heading' },
				visualAnnotations: [
					{ comment: '  Make it smaller  ', tag: ' h1 ', nearbyText: 'Welcome' },
				],
			} )
		);

		try {
			await runCommand( 'session-1', { json: true, inputPayloadPath } );
		} finally {
			await fs.rm( directory, { recursive: true, force: true } );
		}

		expect( runAiCommand ).toHaveBeenCalledWith(
			expect.objectContaining( {
				initialMessage: 'Update the selected heading',
				initialTurnId: '102fe369-58e2-4e3f-aa19-07151756f6d8',
				initialDisplayMessage: '1 annotation submitted',
				initialReply: { sessionId: 'source', entryId: 'message', excerpt: 'Existing heading' },
				initialVisualAnnotations: [
					{
						comment: 'Make it smaller',
						tag: 'h1',
						elementLabel: undefined,
						nearbyText: 'Welcome',
					},
				],
			} )
		);
	} );
} );
