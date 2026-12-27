/**
 * @vitest-environment node
 */
import path from 'node:path';
import { linkMenuItems } from '@studio/agent/core/menu-links';
import { expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	runCli,
	setupCliEnv,
} from '../../site/tests/helpers/cli-e2e';
import type { SiteAccess } from '@studio/agent/core/site-access';

it.skipIf( ! cliE2ePrerequisitesMet() )(
	'links each menu item to the page its address names, and follows that page',
	{ tags: [ 'e2e' ], timeout: 180_000 },
	async () => {
		const env = setupCliEnv();
		const folder = path.join( env.sitesDir, 'menu-links' );
		const wp = async ( ...args: string[] ) => {
			const result = await runCli( [ 'wp', '--path', folder, ...args ], env );
			expect( result.code, result.stderr ).toBe( 0 );
			return result.stdout.trim();
		};
		const site = {
			wpCli: async ( args: string[] ) => ( {
				exitCode: 0,
				stderr: '',
				stdout: await wp( ...args ),
			} ),
		} as unknown as SiteAccess;

		try {
			const created = await runCli(
				[ 'create', '--path', folder, '--name', 'Menu', '--no-start', '--skip-browser' ],
				env
			);
			expect( created.code, created.stderr ).toBe( 0 );
			await wp( 'rewrite', 'structure', '/%postname%/' );
			const page = async ( title: string, status = 'publish' ) =>
				Number(
					await wp(
						'post',
						'create',
						'--post_type=page',
						`--post_status=${ status }`,
						`--post_title=${ title }`,
						'--porcelain'
					)
				);
			const about = await page( 'About' );
			const contact = await page( 'Contact' );
			await page( 'Plans', 'draft' );

			// Each item as written, and the page it should be linked to.
			const items: Array< [ object, number? ] > = [
				[ { url: '/about/' }, about ],
				[ { id: contact }, contact ],
				[ { id: about, url: '/contact/' }, contact ],
				[ { id: about, url: 'https://example.com/' } ],
				[ { id: about, url: '/category/news/' } ],
				[ { id: about, type: 'category' } ],
				[ { url: '/plans/' } ],
			];
			const written = items.map(
				( [ item ] ) =>
					`<!-- wp:navigation-link ${ JSON.stringify( { label: 'Item', ...item } ) } /-->`
			);
			const { content } = await linkMenuItems( site, written.join( '\n' ) );
			const lines = content.split( '\n' );
			items.forEach( ( [ item, id ], index ) => {
				if ( id ) {
					const { id: linked, kind } = JSON.parse( lines[ index ].match( /\{.*\}/ )![ 0 ] );
					expect( { linked, kind }, JSON.stringify( item ) ).toEqual( {
						linked: id,
						kind: 'post-type',
					} );
				} else {
					expect( lines[ index ] ).toBe( written[ index ] );
				}
			} );

			await wp( 'post', 'update', String( about ), '--post_name=about-us' );
			const markup = Buffer.from( lines[ 0 ] ).toString( 'base64' );
			expect( await wp( 'eval', `echo do_blocks( base64_decode( '${ markup }' ) );` ) ).toMatch(
				/href="[^"]*\/about-us\/"/
			);
		} finally {
			await cleanupCliEnv( env );
		}
	}
);
