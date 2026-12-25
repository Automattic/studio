import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHydratedAiSession } from '@studio/agent/node/sessions/manage';
import { getConfigPath } from '@studio/common/lib/config/store';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { startLocalServer, type LocalServer } from '@studio/local';

const startAgentRun = vi.hoisted( () => vi.fn() );
vi.mock( '@studio/agent/node/run-manager', () => ( {
	createAgentRunManager: () => ( { startAgentRun } ),
} ) );

const site = {
	id: 'site-1',
	name: 'Site',
	path: '/site',
	port: 8881,
	phpVersion: '8.3',
};
let directory: string;
let sessionId: string;
let server: LocalServer;

beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-web-annotation-submit-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	startAgentRun.mockReturnValue( { runId: 'run-id' } );
	await fs.writeFile( getConfigPath(), JSON.stringify( { version: 1, sites: [ site ] } ) );
	sessionId = ( await createHydratedAiSession( getSessionsDirectory(), { site } ) ).id;
	server = await startLocalServer( {
		cliBinary: '/unused',
		sessionsRoot: getSessionsDirectory(),
		sitesRoot: directory,
		port: 0,
	} );
} );

afterEach( async () => {
	await server.close();
	vi.unstubAllEnvs();
	await fs.rm( directory, { recursive: true, force: true } );
} );

function submit( visualAnnotations?: unknown ) {
	return fetch( `${ server.url }/api/sessions/${ sessionId }/messages`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( { prompt: 'Fix these', displayMessage: 'Fix these', visualAnnotations } ),
	} );
}

it.each( [
	{ name: 'empty batch', annotations: [] },
	{ name: 'unsafe fields', annotations: [ { comment: 'note', url: 'https://private.test' } ] },
	{
		name: 'over the cap',
		annotations: Array.from( { length: 101 }, () => ( { comment: 'note' } ) ),
	},
] )( 'rejects $name', async ( { annotations } ) => {
	expect( ( await submit( annotations ) ).status ).toBe( 400 );
	expect( startAgentRun ).not.toHaveBeenCalled();
} );
