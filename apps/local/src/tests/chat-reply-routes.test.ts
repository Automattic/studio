import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { startLocalServer } from '../index';

it( 'rejects malformed reply references before starting a run', async () => {
	const directory = mkdtempSync( path.join( os.tmpdir(), 'studio-reply-route-' ) );
	const previous = process.env.DEV_CONFIG_DIR;
	process.env.DEV_CONFIG_DIR = directory;
	const server = await startLocalServer( {
		cliBinary: path.join( directory, 'unused-cli.mjs' ),
		sessionsRoot: path.join( directory, 'sessions' ),
		sitesRoot: path.join( directory, 'sites' ),
		port: 0,
	} );
	try {
		const response = await fetch( `${ server.url }/api/sessions/test/messages`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( {
				prompt: 'Which part?',
				reply: { sessionId: 'chat', entryId: 'message', excerpt: 42 },
			} ),
		} );
		expect( response.status ).toBe( 400 );
		expect( await response.json() ).toMatchObject( { error: 'Invalid reply reference.' } );
		const version = await fetch( `${ server.url }/api/version` ).then( ( result ) =>
			result.json()
		);
		expect( version ).toMatchObject( { capabilities: { agentSteering: true } } );
		const malformedSteer = await fetch( `${ server.url }/api/runs/missing/steer`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { payload: { prompt: 'Shorter' } } ),
		} );
		expect( malformedSteer.status ).toBe( 400 );
		const lateSteer = await fetch( `${ server.url }/api/runs/missing/steer`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { id: 'correction', payload: { prompt: 'Shorter' } } ),
		} );
		expect( await lateSteer.json() ).toBe( false );
		const staleAnswer = await fetch( server.url + '/api/runs/missing/answer', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { questionRequestId: 'previous', answers: { Publish: 'Approve' } } ),
		} );
		expect( staleAnswer.status ).toBe( 409 );
	} finally {
		await server.close();
		if ( previous === undefined ) delete process.env.DEV_CONFIG_DIR;
		else process.env.DEV_CONFIG_DIR = previous;
		rmSync( directory, { recursive: true, force: true } );
	}
} );
