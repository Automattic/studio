import { z } from 'zod';
import { displayTextSchema, fetchLibraryBlueprints } from './library';
import type { LibraryBlueprint } from './library';

const LIBRARY_SITE = 'blueprintlibrary.wordpress.com';
const PAGE_SIZE = 100;
const termSchema = z.object( {
	ID: z.number(),
	name: displayTextSchema,
	slug: z.string(),
	parent: z.number(),
} );
const termsPage = z.object( { found: z.number(), terms: z.array( termSchema ) } );
const postsPage = z.array(
	z.object( { slug: z.string(), 'blueprint-category': z.array( z.number() ) } )
);

async function fetchPage( url: string ) {
	const response = await fetch( url );
	if ( ! response.ok ) {
		throw new Error( `Failed to fetch Blueprint categories: HTTP ${ response.status }` );
	}
	return response.json() as Promise< unknown >;
}

async function fetchTerms() {
	const terms: z.infer< typeof termSchema >[] = [];
	while ( true ) {
		const page = termsPage.parse(
			await fetchPage(
				`https://public-api.wordpress.com/rest/v1.1/sites/${ LIBRARY_SITE }/taxonomies/blueprint-category/terms?number=${ PAGE_SIZE }&offset=${ terms.length }`
			)
		);
		terms.push( ...page.terms );
		if ( ! page.terms.length || terms.length >= page.found ) return terms;
	}
}

// The posts endpoint that returns term names can collapse two terms named "Blog".
async function fetchAssignments( blueprints: LibraryBlueprint[] ) {
	const assignments = new Map< string, number[] >();
	for ( let start = 0; start < blueprints.length; start += PAGE_SIZE ) {
		const slugs = blueprints.slice( start, start + PAGE_SIZE ).map( ( entry ) => entry.slug );
		const query = new URLSearchParams( {
			slug: slugs.join( ',' ),
			per_page: String( PAGE_SIZE ),
			_fields: 'slug,blueprint-category',
		} );
		const posts = postsPage.parse(
			await fetchPage(
				`https://public-api.wordpress.com/wp/v2/sites/${ LIBRARY_SITE }/blueprint?${ query }`
			)
		);
		for ( const post of posts ) assignments.set( post.slug, post[ 'blueprint-category' ] );
	}
	return assignments;
}

export async function fetchStudioBlueprints( options: { locale?: string } = {} ) {
	const blueprints = await fetchLibraryBlueprints( options );
	if ( ! blueprints.length ) return [];
	const [ terms, assignments ] = await Promise.all( [
		fetchTerms(),
		fetchAssignments( blueprints ),
	] );
	const studio = terms.find( ( term ) => term.slug === 'studio' && term.parent === 0 );
	if ( ! studio ) return [];
	const children = terms.filter( ( term ) => term.parent === studio.ID );
	return blueprints.flatMap( ( blueprint ) => {
		const ids = assignments.get( blueprint.slug ) ?? [];
		const categories = children
			.filter( ( term ) => ids.includes( term.ID ) )
			.map( ( { slug, name } ) => ( { slug, name } ) );
		return categories.length || ids.includes( studio.ID ) ? [ { ...blueprint, categories } ] : [];
	} );
}
