import { execFile } from 'child_process';
import { cpSync, mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';
import { navigationEntityLinkReport } from '@studio/agent/node/navigation-entity-links';
import type { HostSite, StudioAgentHost } from '@studio/agent/core/host';

// A WordPress install to link menus on with WP-CLI's `wp`, as a copy:
// STUDIO_TEST_WORDPRESS=~/Studio/site npx vitest run navigation-entity-links
const wordpress = process.env.STUDIO_TEST_WORDPRESS;

describe.runIf( wordpress )( 'menu items written as a url (live)', () => {
	const run = promisify( execFile );
	const wp = async ( at: string, args: string[] ) =>
		( await run( 'wp', [ `--path=${ at }`, ...args ], { maxBuffer: 1e8 } ) ).stdout.trim();
	const host = {
		sites: {
			wpCli: async ( { path: at }: HostSite, args: string[] ) => ( {
				exitCode: 0,
				...( await run( 'wp', [ `--path=${ at }`, ...args ], { maxBuffer: 1e8 } ) ),
			} ),
		},
	} as unknown as StudioAgentHost;

	it( 'written as a url, or by id without a binding, follow their page when its slug changes, and other links stay as written', async () => {
		const root = mkdtempSync( path.join( os.tmpdir(), 'nav-links-' ) );
		cpSync( wordpress!, root, { recursive: true } );
		try {
			const site = { path: root, url: await wp( root, [ 'option', 'get', 'home' ] ), name: 'Nav' };
			// With pretty permalinks, so a page's address holds its slug.
			await wp( root, [ 'option', 'update', 'permalink_structure', '/%postname%/' ] );
			const page = await wp( root, [
				'post',
				'create',
				'--post_type=page',
				'--post_status=publish',
				'--post_title=Studio Test Pots',
				'--post_name=studio-test-pots',
				'--porcelain',
			] );
			const url = await wp( root, [ 'post', 'url', page ] );
			const content = `<!-- wp:navigation-link {"label":"Pots","url":"${ url }"} /--><!-- wp:navigation-link {"label":"Kiln","type":"page","id":${ page },"kind":"post-type","url":"${ url }"} /--><!-- wp:navigation-link {"label":"Elsewhere","url":"https://example.com/"} /-->`;
			const menu = await wp( root, [
				'post',
				'create',
				'--post_type=wp_navigation',
				'--post_status=publish',
				`--post_content=${ content }`,
				'--porcelain',
			] );

			const [ report ] = await navigationEntityLinkReport( host, site as HostSite, [
				{ id: Number( menu ), type: 'wp_navigation', content },
			] );
			expect( report.summary ).toContain( `"Pots" to page ${ page }` );
			expect( report.summary ).toContain( `"Kiln" to page ${ page }` );

			await wp( root, [ 'post', 'update', page, '--post_name=studio-test-pots-renamed' ] );
			const rendered = await wp( root, [
				'eval',
				`echo do_blocks( get_post_field( 'post_content', ${ menu } ) );`,
			] );
			expect( rendered.match( /studio-test-pots-renamed/g ) ).toHaveLength( 2 );
			expect( rendered ).toContain( 'https://example.com/' );
			expect( await wp( root, [ 'post', 'get', menu, '--field=post_content' ] ) ).not.toMatch(
				/"label":"Elsewhere"[^}]*"id"/
			);
		} finally {
			rmSync( root, { recursive: true, force: true } );
		}
	}, 120_000 );
} );
