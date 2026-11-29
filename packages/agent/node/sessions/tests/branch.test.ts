import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { readSessionMetadata } from '@studio/common/lib/session-metadata';
import { branchSession } from '../branch';
import { resolveResumeSessionContext } from '../context';
import { setAiSessionSitePlacement } from '../placement';
import { createAiSession, loadAiSession, deleteAiSession, listAiSessions } from '../store';
import { resolveSessionThinking } from '@studio/agent/protocol/sessions/model';

let directory: string;
let previousConfig: string | undefined;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-chat-branch-' ) );
	previousConfig = process.env.DEV_CONFIG_DIR;
	process.env.DEV_CONFIG_DIR = path.join( directory, 'config' );
} );
afterEach( async () => {
	if ( previousConfig === undefined ) delete process.env.DEV_CONFIG_DIR;
	else process.env.DEV_CONFIG_DIR = previousConfig;
	await fs.rm( directory, { recursive: true, force: true } );
} );
async function seed() {
	const root = path.join( directory, 'sessions' );
	const source = await createAiSession( root );
	const manager = SessionManager.open( source.filePath );
	manager.appendCustomEntry( 'studio.user_prompt', {
		source: 'prompt',
		text: 'Keep the language casual.',
	} );
	manager.appendMessage( {
		role: 'user',
		content: 'Keep the language casual.',
		timestamp: Date.now(),
	} );
	const first = manager.appendMessage( {
		role: 'assistant',
		content: [ { type: 'text', text: 'Good food. Familiar faces.' } ],
		api: 'openai-responses',
		provider: 'openai',
		model: 'test',
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: 'stop',
		timestamp: Date.now(),
	} );
	manager.appendCustomEntry( 'studio.chat_artifact', {
		kind: 'media',
		widgets: [
			{ type: 'image', path: source.filePath.slice( 0, -6 ) + '.screenshots/header.png' },
		],
	} );
	manager.appendCustomEntry( 'studio.turn_closed', { status: 'success' } );
	const pending = manager.appendCustomEntry( 'studio.user_prompt', {
		source: 'prompt',
		text: 'This later turn stays out.',
	} );
	manager.appendMessage( {
		role: 'user',
		content: 'This later turn stays out.',
		timestamp: Date.now(),
	} );
	return { root, source, manager, first, pending };
}
it( 'copies only through the completed turn, keeps the source unchanged and owns copied images', async () => {
	const { root, source, first } = await seed();
	const stem = source.filePath.slice( 0, -6 );
	await fs.mkdir( stem + '.screenshots' );
	await fs.writeFile( stem + '.screenshots/header.png', 'image' );
	const original = await fs.readFile( source.filePath, 'utf8' );
	const branched = await branchSession( root, source.id, first );
	expect( await fs.readFile( source.filePath, 'utf8' ) ).toBe( original );
	const loaded = await loadAiSession( root, branched.id );
	const text = JSON.stringify( loaded.entries );
	expect( text ).toContain( 'Good food. Familiar faces.' );
	expect( text ).not.toContain( 'This later turn stays out.' );
	expect( text ).toContain( 'studio.branch_origin' );
	expect(
		loaded.entries.find(
			( entry ) => entry.type === 'custom' && entry.customType === 'studio.chat_artifact'
		)
	).toMatchObject( {
		data: {
			widgets: [
				{ type: 'image', path: branched.filePath.slice( 0, -6 ) + '.screenshots/header.png' },
			],
		},
	} );
	const manager = SessionManager.open( branched.filePath );
	expect( manager.getHeader()?.parentSession ).toBe( source.filePath );
	expect( manager.buildSessionContext().messages ).toEqual( [
		expect.objectContaining( { role: 'user', content: 'Keep the language casual.' } ),
		expect.objectContaining( {
			role: 'assistant',
			content: [ { type: 'text', text: 'Good food. Familiar faces.' } ],
		} ),
	] );
	await deleteAiSession( root, source.id );
	expect(
		await fs.readFile( branched.filePath.slice( 0, -6 ) + '.screenshots/header.png', 'utf8' )
	).toBe( 'image' );
} );
it( 'keeps the current model, thinking level, active site and sidebar placement', async () => {
	const { root, source, manager, first } = await seed();
	manager.appendCustomEntry( 'studio.session_context', {
		provider: 'anthropic',
		model: 'claude-sonnet-5-5',
		thinking: 'high',
	} );
	manager.appendCustomEntry( 'studio.site_selected', {
		siteName: 'Bistro',
		siteId: 'bistro',
		sitePath: '/sites/bistro',
	} );
	await setAiSessionSitePlacement( source.id, {
		siteId: 'bistro',
		sitePath: '/sites/bistro',
		siteName: 'Bistro',
	} );
	const branched = await branchSession( root, source.id, first );
	const loaded = await loadAiSession( root, branched.id );
	expect( resolveResumeSessionContext( loaded ) ).toMatchObject( {
		provider: 'anthropic',
		model: 'claude-sonnet-5-5',
	} );
	expect( resolveSessionThinking( loaded.entries, 'claude-sonnet-5-5' ) ).toBe( 'high' );
	expect( branched.ownerSiteId ).toBe( 'bistro' );
	expect( JSON.stringify( loaded.entries ) ).toContain( 'studio.site_selected' );
	expect( ( await readSessionMetadata( branched.id ) )?.placement?.siteId ).toBe( 'bistro' );
} );
it( 'rejects incomplete or missing targets without creating a chat', async () => {
	const { root, source, pending } = await seed();
	for ( const target of [ pending, 'missing' ] )
		await expect( branchSession( root, source.id, target ) ).rejects.toThrow( 'completed turn' );
	expect( await listAiSessions( root ) ).toHaveLength( 1 );
} );
it( 'cleans up only the new branch if copying its media fails', async () => {
	const { root, source, first } = await seed();
	await fs.symlink(
		path.join( directory, 'missing-image' ),
		source.filePath.slice( 0, -6 ) + '.screenshots'
	);
	const original = await fs.readFile( source.filePath, 'utf8' );
	await expect( branchSession( root, source.id, first ) ).rejects.toThrow();
	expect( await listAiSessions( root ) ).toHaveLength( 1 );
	expect( await fs.readFile( source.filePath, 'utf8' ) ).toBe( original );
} );
