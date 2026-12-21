import pluginSource from '../../../apps/wordpress-plugin/studio-live-preview.php?raw';
import readme from '../../../apps/wordpress-plugin/readme.txt?raw';
import { describe, expect, it, vi } from 'vitest';
import { MIN_PLUGIN_VERSION, pluginVersion, previewSignInUrl } from './live-preview';
import type { LiveSiteAccess } from '@studio/providers';

const PLUGIN = '/srv/site/wp-content/plugins/studio-live-preview/studio-live-preview.php';

function makeSite( installed?: string ) {
	const write = vi.fn( async ( _file: string, _content: string | Uint8Array ) => {} );
	const site = {
		path: '/srv/site',
		url: 'https://example.test/',
		files: {
			read: vi.fn( async () => {
				if ( installed === undefined ) {
					throw new Error( 'No such file' );
				}
				return new TextEncoder().encode( installed );
			} ),
			write,
		},
		wpCli: vi.fn( async () => ( { exitCode: 0, stdout: 'token\n', stderr: '' } ) ),
	} as unknown as LiveSiteAccess;
	return { site, write };
}

const header = ( version: string ) =>
	`<?php\n/**\n * Plugin Name: WordPress Studio preview\n * Version: ${ version }\n */`;

describe( 'previewSignInUrl', () => {
	it.each( [
		[ 'missing', undefined ],
		[ 'older than the app can drive', header( '1.0.3' ) ],
	] )( 'installs the bundled plugin when the site’s copy is %s', async ( _, installed ) => {
		const { site, write } = makeSite( installed );
		const url = await previewSignInUrl( site, 'https://studio.example' );
		expect( url ).toBe( 'https://example.test/?studio_live_sign_in=token' );
		expect( write.mock.calls.map( ( [ file ] ) => file ) ).toEqual( [
			'/srv/site/wp-content/plugins/studio-live-preview/js/bridge.js',
			PLUGIN,
		] );
		expect( write ).toHaveBeenLastCalledWith( PLUGIN, pluginSource );
	} );

	it.each( [ MIN_PLUGIN_VERSION, '1.10.0', '2.0' ] )(
		'leaves a copy at version %s',
		async ( version ) => {
			const { site, write } = makeSite( header( version ) );
			await previewSignInUrl( site, 'https://studio.example' );
			expect( write ).not.toHaveBeenCalled();
		}
	);

	it.each( [
		[ 'the app that frames it', 'https://studio.example', "'origin' => 'https://studio.example'" ],
		[ 'the site itself, without an app origin', undefined, "'origin' => 'https://example.test'" ],
	] )( 'signs in for %s', async ( _, origin, minted ) => {
		const { site } = makeSite( header( MIN_PLUGIN_VERSION ) );
		await previewSignInUrl( site, origin );
		expect( site.wpCli ).toHaveBeenCalledWith( [ 'eval', expect.stringContaining( minted ) ] );
	} );

	it( 'bundles a plugin this app can drive, with the version its readme states', () => {
		const bundled = pluginVersion( pluginSource );
		expect( readme ).toContain( `Stable tag: ${ bundled }` );
		const { site } = makeSite( header( bundled ) );
		return expect(
			previewSignInUrl( site, 'https://studio.example' ).then( () => site.files.write )
		).resolves.not.toHaveBeenCalled();
	} );
} );
