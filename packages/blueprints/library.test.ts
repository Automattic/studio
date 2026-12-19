import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchLibraryBlueprints } from './library';

const entry = {
	slug: 'apparel',
	title: 'Apparel',
	excerpt: 'A store',
	image: 'https://example.com/apparel.png',
	playground_url: 'https://playground.wordpress.net/?blueprint-url=apparel',
	bundle_url: 'https://example.com/apparel.zip',
	blueprint: { steps: [] },
};

function respond( body: unknown, ok = true ) {
	return vi.spyOn( globalThis, 'fetch' ).mockResolvedValue( {
		ok,
		status: ok ? 200 : 500,
		json: () => Promise.resolve( body ),
	} as Response );
}

describe( 'fetchLibraryBlueprints', () => {
	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'returns the Library entries in camelCase, without malformed ones', async () => {
		respond( {
			blueprints: [ entry, { slug: 'broken' }, { ...entry, slug: 'plain', bundle_url: null } ],
		} );

		expect( await fetchLibraryBlueprints() ).toEqual( [
			{
				slug: 'apparel',
				title: 'Apparel',
				excerpt: 'A store',
				image: entry.image,
				playgroundUrl: entry.playground_url,
				bundleUrl: entry.bundle_url,
				blueprint: { steps: [] },
			},
			expect.objectContaining( { slug: 'plain', bundleUrl: undefined } ),
		] );
	} );

	it( 'decodes HTML entities in display text without interpreting markup or changing Blueprint contents', async () => {
		const blueprint = { siteOptions: { blogname: 'Emma &amp; James' }, steps: [] };
		respond( {
			blueprints: [
				{
					...entry,
					title: 'Emma &amp; James',
					excerpt: 'A wedding &#8212; &#x201C;our day&#x201D; &lt;b&gt;RSVP&lt;/b&gt;',
					images: [ { url: entry.image, alt: 'Emma &amp; James&#39;s wedding' } ],
					blueprint,
				},
			],
		} );
		expect( await fetchLibraryBlueprints() ).toEqual( [
			expect.objectContaining( {
				title: 'Emma & James',
				excerpt: 'A wedding — “our day” <b>RSVP</b>',
				images: [ { url: entry.image, alt: "Emma & James's wedding" } ],
				blueprint,
			} ),
		] );
	} );

	it( 'leaves the Gutenberg plugin out of the Blueprints that do not need it', async () => {
		const plugins = [ 'gravatar-enhanced', 'gutenberg' ];
		respond( {
			blueprints: [ 'quick-start', 'woo-shop', 'development' ].map( ( slug ) => ( {
				...entry,
				slug,
				blueprint: { plugins },
			} ) ),
		} );

		const library = await fetchLibraryBlueprints();

		expect( library.map( ( { slug, blueprint } ) => [ slug, blueprint.plugins ] ) ).toEqual( [
			[ 'quick-start', [ 'gravatar-enhanced' ] ],
			[ 'woo-shop', [ 'gravatar-enhanced' ] ],
			[ 'development', plugins ],
		] );
	} );

	it( 'asks for the given locale', async () => {
		const fetch = respond( { blueprints: [] } );
		await fetchLibraryBlueprints( { locale: 'pt_BR' } );
		expect( fetch ).toHaveBeenCalledWith( expect.stringContaining( '?locale=pt_BR' ) );
	} );

	it( 'throws on an HTTP error or an unexpected response', async () => {
		respond( {}, false );
		await expect( fetchLibraryBlueprints() ).rejects.toThrow( 'HTTP 500' );
		respond( { items: [] } );
		await expect( fetchLibraryBlueprints() ).rejects.toThrow(
			'Invalid Blueprint Library response'
		);
	} );
} );
