import { describe, expect, it } from 'vitest';
import { prepareBlueprint } from './blueprint';

describe( 'prepareBlueprint', () => {
	it( 'imports content with WP-CLI, resets data without SQLite and keeps the site’s name', () => {
		const prepared = prepareBlueprint(
			{
				preferredVersions: { php: '8.3', wp: 'latest' },
				features: { networking: true, intl: true },
				siteOptions: { blogname: 'Goodskin' },
				steps: [
					{ step: 'resetData' },
					{ step: 'installTheme', themeData: { resource: 'bundled', path: './piel.zip' } },
					{ step: 'importWxr', file: { resource: 'bundled', path: './content.xml' } },
					{ step: 'importWxr', file: { resource: 'bundled', path: '/content/products.wxr' } },
					{ step: 'importWxr', file: { resource: 'url', url: 'https://example.test/a.xml' } },
				],
			},
			'/drafts/blueprint',
			'Bakery'
		);

		expect( prepared ).not.toHaveProperty( 'preferredVersions' );
		expect( prepared.features ).toEqual( { networking: true } );
		const steps = prepared.steps as { step: string; command?: string; code?: string }[];
		expect( steps[ 0 ] ).toMatchObject( {
			step: 'runPHP',
			code: expect.stringContaining( 'TRUNCATE' ),
		} );
		expect( steps.map( ( step ) => step.command ?? step.step ) ).toEqual( [
			'runPHP',
			'installTheme',
			'wp plugin install wordpress-importer --activate',
			"wp import '/drafts/blueprint/content.xml' --authors=create",
			"wp import '/drafts/blueprint/content/products.wxr' --authors=create",
			'importWxr',
			'wp plugin deactivate wordpress-importer --uninstall',
			'setSiteOptions',
		] );
		expect( steps.at( -1 ) ).toEqual( { step: 'setSiteOptions', options: { blogname: 'Bakery' } } );
	} );
} );
