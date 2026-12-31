import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { STUDIO_BOT } from './bots';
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

it( 'lists the bots without waiting for their WordPress, and updates it only once it’s there', async () => {
	// Never answers, like a WordPress that takes long to update.
	const execute = vi.fn( () => [ { on: () => {} } ] as never );
	expect( await getOrganizationBots( execute ) ).toEqual( [ STUDIO_BOT ] );
	expect( execute ).not.toHaveBeenCalled();
	expect( await fs.readdir( config ) ).toEqual( [] );

	await fs.mkdir( path.join( config, 'organization' ) );
	const ledger = { id: 'ledger', name: 'Ledger', files: [] };
	await fs.writeFile(
		path.join( config, 'organization', 'bots.json' ),
		JSON.stringify( [ ledger ] )
	);
	for ( let i = 0; i < 2; i++ ) {
		expect( await getOrganizationBots( execute ) ).toEqual( [ { id: 'ledger', name: 'Ledger' } ] );
	}
	expect( execute ).toHaveBeenCalledOnce();
} );
