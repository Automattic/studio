/**
 * @vitest-environment node
 */
import { rmSync } from 'node:fs';
import path from 'node:path';
import { findTitlelessTemplates } from '@studio/agent/core/page-template';
import { runWpCliTool } from '@studio/agent/core/tools/wp-cli';
import { expect, it } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	runCli,
	setupCliEnv,
} from '../../site/tests/helpers/cli-e2e';
import type { SiteAccess } from '@studio/agent/core/site-access';

it.skipIf( ! cliE2ePrerequisitesMet() )(
	'saves a page that has its own h1 with the theme’s template that leaves out the title',
	{ tags: [ 'e2e' ], timeout: 180_000 },
	async () => {
		const env = setupCliEnv();
		const folder = path.join( env.sitesDir, 'page-template' );
		const wp = async ( ...args: string[] ) => {
			const result = await runCli( [ 'wp', '--path', folder, ...args ], env );
			expect( result.code, result.stderr ).toBe( 0 );
			return result.stdout.trim();
		};
		const site = {
			wpCli: async ( args: string[] ) => {
				const { code, ...output } = await runCli( [ 'wp', '--path', folder, ...args ], env );
				return { exitCode: code, ...output };
			},
		} as unknown as SiteAccess;
		const own =
			'<!-- wp:heading {"level":1} --><h1 class="wp-block-heading">Fresh bread</h1><!-- /wp:heading -->';

		try {
			const created = await runCli(
				[ 'create', '--path', folder, '--name', 'Titles', '--no-start', '--skip-browser' ],
				env
			);
			expect( created.code, created.stderr ).toBe( 0 );
			const create = async ( ...args: string[] ) =>
				Number( await wp( 'post', 'create', '--post_status=publish', '--porcelain', ...args ) );
			const page = await create( '--post_type=page', '--post_title=Home' );
			const post = await create( '--post_title=News' );
			const newPage = [ '--post_type=page' ];

			const cases: Array< [ string[], string, number[], ( string | undefined )[] ] > = [
				[ [], own, [ page, post ], [ 'page-no-title', undefined ] ],
				[ newPage, own, [ 0 ], [ 'page-no-title' ] ],
				[ [], own, [ 0 ], [ undefined ] ],
				[ [], own.replace( /h1/g, 'h2' ), [ page ], [ undefined ] ],
				[ [ '--page_template=default' ], own, [ page ], [ undefined ] ],
			];
			for ( const [ args, content, ids, expected ] of cases ) {
				expect( await findTitlelessTemplates( site, args, content, ids ) ).toEqual( expected );
			}

			// WordPress takes the template in the save.
			const saved = await create(
				...newPage,
				`--post_content=${ own }`,
				'--page_template=page-no-title'
			);
			expect( await wp( 'post', 'meta', 'get', String( saved ), '_wp_page_template' ) ).toBe(
				'page-no-title'
			);
			// A page that has a template keeps it, and a theme without such a template changes nothing.
			expect( await findTitlelessTemplates( site, [], own, [ saved ] ) ).toEqual( [ undefined ] );
			const theme = await wp( 'option', 'get', 'stylesheet' );
			rmSync( path.join( folder, 'wp-content/themes', theme, 'templates', 'page-no-title.html' ) );
			expect( await findTitlelessTemplates( site, [], own, [ page ] ) ).toEqual( [ undefined ] );

			// WordPress refuses every update to a page whose template is gone, though it saves the change.
			await runWpCliTool.handler(
				{ nameOrPath: 'Titles', command: `post update ${ saved } --post_title=Bakery` },
				{ liveSite: site } as never
			);
			expect( await wp( 'post', 'get', String( saved ), '--field=post_title' ) ).toBe( 'Bakery' );
		} finally {
			await cleanupCliEnv( env );
		}
	}
);
