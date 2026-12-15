import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	createAiSession,
	loadAiSession,
	appendStudioEntry,
} from '@studio/agent/node/sessions/store';
import { getBranchOrigin } from '@studio/agent/protocol/branching';
import { expect, it } from 'vitest';
import { startLocalServer } from '../index';

it( 'advertises the optional route and creates an independent branch at a completed turn', async () => {
	const directory = await mkdtemp( path.join( os.tmpdir(), 'studio-branch-http-' ) );
	const previous = process.env.DEV_CONFIG_DIR;
	process.env.DEV_CONFIG_DIR = path.join( directory, 'config' );
	const root = path.join( directory, 'sessions' );
	const source = await createAiSession( root );
	await appendStudioEntry( root, source.id, 'studio.user_prompt', {
		source: 'prompt',
		text: 'Try a warmer headline.',
	} );
	const target = ( await loadAiSession( root, source.id ) ).entries.at( -1 )!.id;
	await appendStudioEntry( root, source.id, 'studio.turn_closed', { status: 'success' } );
	const server = await startLocalServer( {
		cliBinary: path.join( directory, 'unused-cli.mjs' ),
		sessionsRoot: root,
		sitesRoot: path.join( directory, 'sites' ),
		port: 0,
	} );
	try {
		expect( await ( await fetch( `${ server.url }/api/version` ) ).json() ).toMatchObject( {
			capabilities: { branchSession: true },
		} );
		const response = await fetch( `${ server.url }/api/sessions/${ source.id }/branch`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { entryId: target } ),
		} );
		expect( response.status ).toBe( 200 );
		const branched = await response.json();
		expect( branched.id ).not.toBe( source.id );
		expect( getBranchOrigin( ( await loadAiSession( root, branched.id ) ).entries )?.data ).toEqual(
			{ sessionId: source.id, entryId: target }
		);
	} finally {
		await server.close();
		if ( previous === undefined ) delete process.env.DEV_CONFIG_DIR;
		else process.env.DEV_CONFIG_DIR = previous;
		await rm( directory, { recursive: true, force: true } );
	}
} );
