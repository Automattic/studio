import { execFile } from 'child_process';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';
import { styleVariationContrast } from '@studio/agent/node/style-variation-contrast';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

// Renders a running site's front page with a style variation of its active theme:
// STUDIO_BLOCK_EDITOR_URL=http://localhost:8881 STUDIO_BLOCK_EDITOR_PATH=~/Studio/site npx vitest run style-variation-contrast
const siteUrl = process.env.STUDIO_BLOCK_EDITOR_URL;
const sitePath = process.env.STUDIO_BLOCK_EDITOR_PATH;

describe.runIf( siteUrl && sitePath )(
	'a style variation before the user switches to it (live)',
	() => {
		const run = promisify( execFile );
		const host = {
			sites: {
				wpCli: async ( { path: at }: HostSite, args: string[] ) => ( {
					exitCode: 0,
					...( await run( 'wp', [ `--path=${ at }`, ...args ], { maxBuffer: 1e8 } ) ),
				} ),
			},
		} as unknown as StudioAgentHost;
		const site = { path: sitePath!, url: siteUrl!, name: 'Live' } as HostSite;

		it( 'measures the front page in its colors, with nothing saved', async () => {
			const { stdout } = await run( 'wp', [
				`--path=${ sitePath }`,
				'option',
				'get',
				'stylesheet',
			] );
			const styles = path.join( sitePath!, 'wp-content/themes', stdout.trim(), 'styles' );
			const file = path.join( styles, 'studio-test-murky.json' );
			mkdirSync( styles, { recursive: true } );
			writeFileSync(
				file,
				JSON.stringify( {
					version: 3,
					title: 'Murky',
					styles: {
						color: { background: '#131517', text: '#262b2f' },
						elements: { heading: { color: { text: '#262b2f' } } },
					},
				} )
			);
			try {
				const lines = ( await styleVariationContrast( host, site, file ) ) ?? [];
				expect( lines.join( '\n' ) ).toContain(
					'is #262b2f text on #131517, a contrast ratio of 1.3:1'
				);
				// The live page keeps the site's own colors.
				const { stdout: live } = await run( 'curl', [ '-s', siteUrl! ] );
				expect( live ).not.toContain( '#262b2f' );
			} finally {
				rmSync( file );
			}
		}, 120_000 );
	}
);
