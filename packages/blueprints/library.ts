import { decodeHTML } from 'entities';
import { z } from 'zod';
import type { Blueprint } from './validate';

const LIBRARY_URL = 'https://public-api.wordpress.com/wpcom/v2/studio-app/blueprints';

export const displayTextSchema = z.string().transform( ( text ) => decodeHTML( text ) );
const galleryImageSchema = z.object( {
	url: z.string().min( 1 ),
	alt: displayTextSchema.optional(),
} );

const libraryEntrySchema = z.object( {
	slug: z.string(),
	title: displayTextSchema,
	excerpt: displayTextSchema,
	image: z.string(),
	images: z.array( galleryImageSchema ).optional().catch( undefined ),
	playground_url: z.string(),
	blueprint: z.record( z.string(), z.unknown() ),
	bundle_url: z.string().nullable().optional(),
} );

// These Blueprints list the Gutenberg plugin, which they don't need: WordPress has the block
// editor already. It is a 53 MB download that unpacks to 247 MB, a third of what "Commerce"
// downloads. Studio leaves it out until the Library's own copies do.
const BLUEPRINTS_WITHOUT_GUTENBERG = [ 'woo-shop', 'quick-start' ];

function withoutGutenberg( slug: string, blueprint: Blueprint ): Blueprint {
	const plugins: unknown = blueprint.plugins;
	if ( ! BLUEPRINTS_WITHOUT_GUTENBERG.includes( slug ) || ! Array.isArray( plugins ) ) {
		return blueprint;
	}
	return {
		...blueprint,
		plugins: plugins.filter( ( plugin ) => plugin !== 'gutenberg' ),
	} as Blueprint;
}

export interface LibraryBlueprint {
	// Studio child terms, populated by fetchStudioBlueprints.
	categories?: { slug: string; name: string }[];
	slug: string;
	title: string;
	excerpt: string;
	image: string;
	images?: z.infer< typeof galleryImageSchema >[];
	playgroundUrl: string;
	// A zip with the Blueprint and the files its steps use, when it has any.
	bundleUrl?: string;
	blueprint: Blueprint;
}

export async function fetchLibraryBlueprints( { locale }: { locale?: string } = {} ): Promise<
	LibraryBlueprint[]
> {
	const url = locale ? `${ LIBRARY_URL }?locale=${ encodeURIComponent( locale ) }` : LIBRARY_URL;
	const response = await fetch( url );
	if ( ! response.ok ) {
		throw new Error( `Failed to fetch the Blueprint Library: HTTP ${ response.status }` );
	}

	const entries = ( ( await response.json() ) as { blueprints?: unknown } | null )?.blueprints;
	if ( ! Array.isArray( entries ) ) {
		throw new Error( 'Invalid Blueprint Library response' );
	}

	return entries.flatMap( ( entry ) => {
		const parsed = libraryEntrySchema.safeParse( entry );
		if ( ! parsed.success ) {
			return [];
		}
		const { playground_url, bundle_url, blueprint, ...rest } = parsed.data;
		return {
			...rest,
			playgroundUrl: playground_url,
			bundleUrl: bundle_url ?? undefined,
			blueprint: withoutGutenberg( rest.slug, blueprint as Blueprint ),
		};
	} );
}
