import { parse } from 'yaml';
import { skillFiles } from './skills';

export type DesignCatalogKind = 'directions' | 'layouts';

export interface DesignEntry {
	name: string;
	description: string;
	details: string;
	ground?: 'light' | 'dark';
	compositions?: string;
}

// One markdown file per entry: `title` and `description` in the frontmatter
// are shown to the agent when choosing; the body is only returned for drawn
// entries.
export const DESIGN_CATALOGS: Record<
	DesignCatalogKind,
	{ folder: string; placeholder: string; label: string }
> = {
	directions: {
		folder: 'artistic-directions',
		placeholder: '{{direction-index}}',
		label: 'Artistic direction',
	},
	layouts: { folder: 'layouts', placeholder: '{{layout-index}}', label: 'Layout concept' },
};

export const DESIGN_CATALOG_KINDS = Object.keys( DESIGN_CATALOGS ) as DesignCatalogKind[];
export const DESIGN_OPTIONS = 4;
export const MAX_CHOSEN_LAYOUTS = 2;
export const MIN_DRAW_POOL = 6;

const cachedCatalogs = new Map< DesignCatalogKind, DesignEntry[] >();

function parseDesignEntry( contents: string ): DesignEntry | null {
	const match = contents.match( /^---\n([\s\S]*?)\n---\n([\s\S]*)$/ );
	if ( ! match ) return null;
	const { title, description, ground, compositions } = parse( match[ 1 ] ) ?? {};
	const details = match[ 2 ].trim();
	if ( ! title || ! description || ! details ) return null;
	return {
		name: String( title ),
		description: String( description ),
		details,
		...( ground === 'light' || ground === 'dark' ? { ground } : {} ),
		...( compositions ? { compositions: String( compositions ) } : {} ),
	};
}

export function loadDesignCatalog( kind: DesignCatalogKind ): DesignEntry[] {
	const cached = cachedCatalogs.get( kind );
	if ( cached ) return cached;
	const entries = skillFiles( 'visual-design', DESIGN_CATALOGS[ kind ].folder )
		.filter( ( [ file ] ) => file.endsWith( '.md' ) && file !== 'README.md' )
		.flatMap( ( [ , contents ] ) => parseDesignEntry( contents ) ?? [] );
	cachedCatalogs.set( kind, entries );
	return entries;
}

export function shuffle< T >( items: T[], random: () => number ): T[] {
	const result = [ ...items ];
	for ( let i = result.length - 1; i > 0; i-- ) {
		const j = Math.floor( random() * ( i + 1 ) );
		[ result[ i ], result[ j ] ] = [ result[ j ], result[ i ] ];
	}
	return result;
}

// Shuffled on every render so no entry gains an edge from its place in the list.
export function renderDesignCatalogIndex(
	body: string,
	random: () => number = Math.random
): string {
	for ( const kind of DESIGN_CATALOG_KINDS ) {
		const { placeholder } = DESIGN_CATALOGS[ kind ];
		if ( ! body.includes( placeholder ) ) continue;
		const rendered = shuffle( loadDesignCatalog( kind ), random )
			.map( ( entry ) => `- **${ entry.name }** — ${ entry.description }` )
			.join( '\n' );
		// A function replacer: descriptions may contain `$` sequences that a
		// string replacement would expand.
		body = body.replace( placeholder, () => rendered );
	}
	return body;
}

export function findDesignEntry( kind: DesignCatalogKind, name: string ): DesignEntry | undefined {
	const wanted = name.trim().toLowerCase();
	return loadDesignCatalog( kind ).find( ( entry ) => entry.name.toLowerCase() === wanted );
}

// How much two names look alike, from 0 to 1: the share of letter pairs they have in common.
function similarity( a: string, b: string ): number {
	const pairs = ( name: string ) =>
		Array.from( { length: name.length - 1 }, ( _, i ) => name.slice( i, i + 2 ).toLowerCase() );
	const left = pairs( a );
	const right = pairs( b );
	const total = left.length + right.length;
	const shared = left.filter( ( pair ) => {
		const at = right.indexOf( pair );
		return at >= 0 && right.splice( at, 1 );
	} );
	return ( 2 * shared.length ) / total;
}

// The entry a name rules out, also when it is misspelt. A look the catalog lacks rules out nothing:
// the draw can't return it anyway.
function findExcludedEntry( kind: DesignCatalogKind, name: string ): DesignEntry | undefined {
	return (
		findDesignEntry( kind, name ) ??
		loadDesignCatalog( kind ).find( ( entry ) => similarity( entry.name, name.trim() ) >= 0.7 )
	);
}

export interface DesignDrawRequest {
	kind: DesignCatalogKind;
	count: number;
	chosen?: string[];
	excluded?: string[];
	shown?: string[];
}

function findChosenEntry( kind: DesignCatalogKind, name: string ): DesignEntry {
	const entry = findDesignEntry( kind, name );
	if ( ! entry ) {
		throw new Error(
			`"${ name }" is not a catalog ${ DESIGN_CATALOGS[
				kind
			].label.toLowerCase() }. Pass catalog names verbatim; if the brief asks for something the catalog lacks, skip this draw and design it from the brief. Catalog: ${ loadDesignCatalog(
				kind
			)
				.map( ( e ) => e.name )
				.join( ', ' ) }`
		);
	}
	return entry;
}

export function drawDesignEntries(
	{ kind, count, chosen = [], excluded = [], shown = [] }: DesignDrawRequest,
	random: () => number = Math.random
): DesignEntry[] {
	const picked = [ ...new Set( chosen.map( ( name ) => findChosenEntry( kind, name ) ) ) ];
	const unseen = loadDesignCatalog( kind ).filter( ( entry ) => ! shown.includes( entry.name ) );
	const seen = picked.filter( ( entry ) => ! unseen.includes( entry ) );
	if ( seen.length ) {
		throw new Error(
			`Already shown to the user: ${ seen
				.map( ( entry ) => entry.name )
				.join( ', ' ) }. Choose others.`
		);
	}
	if ( kind === 'directions' ) {
		if ( picked.length ) {
			if ( picked.length < count ) {
				throw new Error( `Pass the ${ count } named directions in chosen, or none to draw.` );
			}
			return picked.slice( 0, count );
		}
		const ruledOut = new Set( excluded.map( ( name ) => findExcludedEntry( kind, name ) ) );
		const allowed = loadDesignCatalog( kind ).filter( ( entry ) => ! ruledOut.has( entry ) );
		if ( allowed.length < MIN_DRAW_POOL ) {
			throw new Error(
				`Only ${ allowed.length } directions are left to draw from. Rule out only the directions that clearly do not suit the site, so at least ${ MIN_DRAW_POOL } remain.`
			);
		}
		const fresh = allowed.filter( ( entry ) => unseen.includes( entry ) );
		const pool = shuffle( fresh.length >= count ? fresh : allowed, random );
		if ( count < 2 ) return pool.slice( 0, count );
		const anchors = ( [ 'light', 'dark' ] as const ).flatMap(
			( ground ) => pool.find( ( entry ) => entry.ground === ground ) ?? []
		);
		const rest = pool.filter( ( entry ) => ! anchors.includes( entry ) );
		return shuffle( [ ...anchors, ...rest ].slice( 0, count ), random );
	}
	const kept = picked.slice( 0, Math.min( count, MAX_CHOSEN_LAYOUTS ) );
	const drawn = shuffle(
		unseen.filter( ( entry ) => ! kept.includes( entry ) ),
		random
	);
	return shuffle( [ ...kept, ...drawn.slice( 0, count - kept.length ) ], random );
}
