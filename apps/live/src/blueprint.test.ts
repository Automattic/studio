import { describe, expect, it, vi } from 'vitest';
import { prepareBlueprint, textOutsideTags } from './blueprint';
import { openNewSite } from './ssh';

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
		expect( prepared.siteOptions ).toEqual( {} );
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

describe( 'openNewSite', () => {
	const refused = Object.assign( new Error( 'Sorry, you are not allowed to view that resource.' ), {
		code: 'rest_cannot_view',
	} );

	it( 'asks again while WordPress.com refuses a site it just made', async () => {
		const access = {} as never;
		const open = vi
			.fn()
			.mockRejectedValueOnce( refused )
			.mockResolvedValueOnce( undefined )
			.mockResolvedValue( access );
		expect( await openNewSite( open, { pause: 0 } ) ).toBe( access );
		expect( open ).toHaveBeenCalledTimes( 3 );
	} );

	it( 'gives up after the wait, and at once on another error', async () => {
		await expect( openNewSite( () => Promise.reject( refused ), { wait: -1 } ) ).rejects.toBe(
			refused
		);
		const other = new Error( 'offline' );
		const open = vi.fn().mockRejectedValue( other );
		await expect( openNewSite( open, { pause: 0 } ) ).rejects.toBe( other );
		expect( open ).toHaveBeenCalledOnce();
	} );
} );

describe( 'textOutsideTags', () => {
	it( 'keeps what a page says, without its tags, styles or scripts', () => {
		const page =
			'<html><style>p { color: red }</style><body><p>Plugin not found.</p>' +
			'<SCRIPT type="x">alert( 1 < 2 )</SCRIPT><p>Try again</p></body></html>';
		expect( textOutsideTags( page ).replace( /\s+/g, ' ' ).trim() ).toBe(
			'Plugin not found. Try again'
		);
		expect( textOutsideTags( 'Step 2 failed: 3 > 2' ) ).toBe( 'Step 2 failed: 3 > 2' );
	} );
} );
