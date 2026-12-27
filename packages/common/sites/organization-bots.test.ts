import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getOrganizationBots } from './organization-bots';

let config: string;
beforeEach( async () => {
	config = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-bots-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', config );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
} );
afterEach( async () => {
	vi.unstubAllEnvs();
	await fs.rm( config, { recursive: true, force: true } );
} );

it( 'lists the saved bots without setting up their WordPress', async () => {
	expect( await getOrganizationBots() ).toEqual( [ { id: 'studio', name: 'WordPress Studio' } ] );
	expect( await fs.readdir( config ) ).toEqual( [] );

	await fs.mkdir( path.join( config, 'organization' ) );
	const ledger = { id: 'ledger', name: 'Ledger', files: [] };
	await fs.writeFile(
		path.join( config, 'organization', 'bots.json' ),
		JSON.stringify( [ ledger ] )
	);
	expect( await getOrganizationBots() ).toEqual( [ { id: 'ledger', name: 'Ledger' } ] );
} );
