import { afterEach, expect, it, vi } from 'vitest';
import { fetchStudioBlueprints } from './studio-library';

const studio = { ID: 10, name: 'Studio', slug: 'studio', parent: 0 };
const blog = { ID: 11, name: 'Blog &amp; Journal', slug: 'blog-studio', parent: 10 };
const otherBlog = { ID: 12, name: 'Blog &amp; Journal', slug: 'blog', parent: 0 };

function entry( slug: string ) {
	return {
		slug,
		title: slug,
		excerpt: '',
		image: '',
		playground_url: '',
		blueprint: { steps: [] },
	};
}

afterEach( () => vi.restoreAllMocks() );

it( 'uses the assigned term IDs to distinguish same-named categories under different parents', async () => {
	const blueprints = [ 'both-blogs', 'other-blog', 'child-only', 'outside', 'missing' ].map(
		entry
	);
	const fetch = vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( input ) => {
		const url = new URL( String( input ) );
		if ( url.pathname.includes( '/studio-app/' ) ) return Response.json( { blueprints } );
		if ( url.pathname.includes( '/taxonomies/' ) ) {
			const terms = url.searchParams.get( 'offset' ) === '0' ? [ studio, otherBlog ] : [ blog ];
			return Response.json( { found: 3, terms } );
		}
		return Response.json( [
			{ slug: 'both-blogs', 'blueprint-category': [ 10, 11, 12 ] },
			{ slug: 'other-blog', 'blueprint-category': [ 10, 12 ] },
			{ slug: 'child-only', 'blueprint-category': [ 11 ] },
			{ slug: 'outside', 'blueprint-category': [ 12 ] },
		] );
	} );
	const result = await fetchStudioBlueprints( { locale: 'fr' } );
	expect( result.map( ( { slug, categories } ) => [ slug, categories ] ) ).toEqual( [
		[ 'both-blogs', [ { slug: 'blog-studio', name: 'Blog & Journal' } ] ],
		[ 'other-blog', [] ],
		[ 'child-only', [ { slug: 'blog-studio', name: 'Blog & Journal' } ] ],
	] );
	expect( fetch ).toHaveBeenCalledWith( expect.stringContaining( 'locale=fr' ) );
} );

it( 'reports failed category requests so the gallery can offer a retry', async () => {
	vi.spyOn( globalThis, 'fetch' )
		.mockResolvedValueOnce( Response.json( { blueprints: [ entry( 'blog' ) ] } ) )
		.mockImplementation( async () => new Response( null, { status: 500 } ) );
	await expect( fetchStudioBlueprints() ).rejects.toThrow( 'HTTP 500' );
} );
