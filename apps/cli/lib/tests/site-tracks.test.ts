// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getConfigPath } from '@studio/common/lib/config/store';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { vi } from 'vitest';

vi.unmock( 'proper-lockfile' );

const site = {
	id: 'caller-supplied-user@example.com',
	name: 'Private site title',
	path: '/private/site/path',
	adminUsername: 'private-user',
	port: 8881,
	phpVersion: '8.3',
};
const preview = {
	atomicSiteId: 12345,
	userId: 42,
	localSiteId: site.id,
	url: 'private-preview.wpcomstaging.com',
	shareUrl: 'https://private-preview.wpcomstaging.com/?share=private-token',
	date: Date.now(),
};
let directory: string;

beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-preview-tracks-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	await fs.writeFile(
		getConfigPath(),
		JSON.stringify( { version: 1, sites: [ site ], snapshots: [ preview ] } )
	);
} );

afterEach( async () => {
	vi.unstubAllEnvs();
	await fs.rm( directory, { recursive: true, force: true } );
} );

it( 'never sends the site name, path or URL', async () => {
	const props = await getSiteTracksProps( { siteFolder: site.path }, preview );
	expect( Object.keys( props ) ).toEqual( [ 'site_id', 'preview_id' ] );
	for ( const value of [
		site.id,
		site.name,
		site.path,
		site.adminUsername,
		preview.url,
		preview.shareUrl,
		String( preview.atomicSiteId ),
		String( preview.userId ),
	] ) {
		expect( Object.values( props ) ).not.toContain( value );
	}
} );
