import path from 'path';
import { describe, expect, it } from 'vitest';
import { createFakeHostWithSites } from '@studio/agent/node/tests/fake-host';
import { SitePin } from '../site-pin';

const SITES = [
	{ name: 'Shop', path: '/sites/shop' },
	{ name: 'Blog', path: '/sites/blog' },
	{ name: 'New', path: '/sites/new' },
];

const siteHost = () => createFakeHostWithSites( SITES );

const shop = { name: 'Shop', path: '/sites/shop', running: true };

describe( 'SitePin', () => {
	it( "changes the request's site without asking", async () => {
		const pin = new SitePin( siteHost(), shop );
		expect(
			await pin.confirmationFor( 'install_taxonomy_scripts', { nameOrPath: 'Shop' } )
		).toBeUndefined();
		expect(
			await pin.confirmationFor( 'Write', { path: '/sites/shop/wp-content/a.css' } )
		).toBeUndefined();
	} );

	it( 'asks before changing another site, once per site', async () => {
		const pin = new SitePin( siteHost(), shop );
		const ask = await pin.confirmationFor( 'Edit', { path: 'blog/wp-content/themes/t/style.css' } );
		expect( ask?.confirmation.question ).toBe(
			'Also change "Blog"? This request is about "Shop".'
		);
		ask?.allow();
		expect(
			await pin.confirmationFor( 'install_taxonomy_scripts', { nameOrPath: 'Blog' } )
		).toBeUndefined();
	} );

	it( 'asks before WP-CLI changes another site, and lets it read one', async () => {
		const pin = new SitePin( siteHost(), shop );
		expect(
			( await pin.confirmationFor( 'wp_cli', { nameOrPath: 'Blog', command: 'post delete 4' } ) )
				?.confirmation.question
		).toBe( 'Also change "Blog"? This request is about "Shop".' );
		for ( const command of [
			'option get blogname',
			'post list --post_type=page',
			'theme status',
		] ) {
			expect(
				await pin.confirmationFor( 'wp_cli', { nameOrPath: 'Blog', command } )
			).toBeUndefined();
		}
	} );

	it( "asks before a shell command runs WP-CLI on another site, reading or not, and runs it on the request's own", async () => {
		const pin = new SitePin( siteHost(), shop );
		const question =
			'Run WP-CLI on "Blog"? This request is about "Shop", and WordPress writes to a site\'s database each time WP-CLI boots it, even for a command that only reads.';
		for ( const command of [
			'cd blog && studio wp option get home',
			'for d in shop blog; do ( cd $d && wp post list ); done',
			'studio wp --path=/sites/blog plugin list',
		] ) {
			expect( ( await pin.confirmationFor( 'Bash', { command } ) )?.confirmation.question ).toBe(
				question
			);
		}
		for ( const command of [ 'cd shop && studio wp option update blogname X', 'ls blog' ] ) {
			expect( await pin.confirmationFor( 'Bash', { command } ) ).toBeUndefined();
		}
		expect(
			await new SitePin( siteHost(), null ).confirmationFor( 'Bash', {
				command: 'cd blog && wp option get home',
			} )
		).toBeUndefined();
	} );

	it( 'reads other sites freely', async () => {
		const pin = new SitePin( siteHost(), shop );
		expect(
			await pin.confirmationFor( 'Read', { path: '/sites/blog/wp-config.php' } )
		).toBeUndefined();
		expect( await pin.confirmationFor( 'Write', { path: '/tmp/notes.md' } ) ).toBeUndefined();
	} );

	it( 'pins the first changed site when none is active, and includes sites the turn creates', async () => {
		const pin = new SitePin( siteHost(), null );
		expect( pin.localRequestSite() ).toBeUndefined();
		expect( await pin.confirmationFor( 'site_import', { nameOrPath: 'Shop' } ) ).toBeUndefined();
		await pin.created( 'New' );
		expect( await pin.confirmationFor( 'Write', { path: '/sites/new/x.php' } ) ).toBeUndefined();
		expect(
			( await pin.confirmationFor( 'site_import', { nameOrPath: 'Blog' } ) )?.confirmation.question
		).toBe( 'Also change "Blog"? This request is about "Shop".' );
		// The pin names sites by their resolved path: C:\sites\shop on Windows.
		expect( pin.localSitePaths() ).toEqual(
			[ '/sites/shop', '/sites/new' ].map( ( p ) => path.resolve( p ) )
		);
		expect( pin.localRequestSite() ).toBe( path.resolve( '/sites/shop' ) );
	} );

	it( 'names the site a turn creates as its own when it has none', async () => {
		const pin = new SitePin( siteHost(), null );
		await pin.created( 'New' );
		expect( pin.localRequestSite() ).toBe( path.resolve( '/sites/new' ) );
		expect( new SitePin( siteHost(), shop ).localRequestSite() ).toBe(
			path.resolve( '/sites/shop' )
		);
	} );

	it( 'asks before creating a site while the request has one, once', async () => {
		const pin = new SitePin( siteHost(), shop );
		const ask = await pin.confirmationFor( 'site_create', { name: "Joe's Bakery" } );
		expect( ask?.confirmation.question ).toBe(
			'Create a new site "Joe\'s Bakery"? This request is about "Shop".'
		);
		ask?.allow();
		expect( await pin.confirmationFor( 'site_create', { name: 'Two' } ) ).toBeUndefined();
		expect(
			await new SitePin( siteHost(), null ).confirmationFor( 'site_create', { name: 'New' } )
		).toBeUndefined();
	} );

	it( 'asks before a local change while a WordPress.com site is active', async () => {
		const pin = new SitePin( siteHost(), {
			name: 'Live',
			path: '',
			running: true,
			remote: { host: 'wpcom', id: 7 },
		} );
		expect(
			await pin.confirmationFor( 'install_taxonomy_scripts', { nameOrPath: 'Shop' } )
		).toBeTruthy();
	} );
} );
