import {
	DESIGN_CATALOG_KINDS,
	drawDesignEntries,
	loadDesignCatalog,
	renderDesignCatalogIndex,
} from '@studio/agent/core/design-catalog';
import { findSkill } from '@studio/agent/core/skills';

function seededRandom( seed: number ): () => number {
	let state = seed;
	return () => {
		state = ( state * 1664525 + 1013904223 ) % 4294967296;
		return state / 4294967296;
	};
}

describe( 'design catalogs', () => {
	it( 'holds at least five layout concepts with unique names and build and fallback notes, no fit hints', () => {
		const concepts = loadDesignCatalog( 'layouts' );
		expect( concepts.length ).toBeGreaterThanOrEqual( 5 );
		expect( new Set( concepts.map( ( c ) => c.name ) ).size ).toBe( concepts.length );
		for ( const concept of concepts ) {
			expect( concept.description, concept.name ).not.toBe( '' );
			expect( concept.details, concept.name ).toMatch( /^Build: /m );
			expect( concept.details, concept.name ).toMatch( /^Fallback: /m );
			expect( concept.details, concept.name ).not.toMatch( /^Fits: /m );
		}
	} );

	it( 'holds at least ten artistic directions with unique names, a ground, and every cue line', () => {
		const directions = loadDesignCatalog( 'directions' );
		for ( const direction of directions ) {
			expect( [ 'light', 'dark' ], direction.name ).toContain( direction.ground );
		}
		expect( directions.length ).toBeGreaterThanOrEqual( 10 );
		expect( new Set( directions.map( ( d ) => d.name ) ).size ).toBe( directions.length );
		for ( const direction of directions ) {
			expect( direction.description, direction.name ).not.toBe( '' );
			for ( const cue of [
				'Palette',
				'Type',
				'Surface',
				'Shapes',
				'Imagery',
				'Motion',
				'Avoid',
			] ) {
				expect( direction.details, `${ direction.name } ${ cue }` ).toMatch(
					new RegExp( `^${ cue }: `, 'm' )
				);
			}
		}
	} );
} );

describe( 'renderDesignCatalogIndex', () => {
	it( 'lists every catalog entry by name and description, without its notes', () => {
		const rendered = renderDesignCatalogIndex( findSkill( 'visual-design' )!.body );
		expect( rendered ).not.toContain( '{{layout-index}}' );
		expect( rendered ).not.toContain( '{{direction-index}}' );
		for ( const kind of DESIGN_CATALOG_KINDS ) {
			for ( const entry of loadDesignCatalog( kind ) ) {
				expect( rendered ).toContain( `- **${ entry.name }** — ${ entry.description }` );
				expect( rendered ).not.toContain( entry.details.split( '\n' )[ 0 ] );
			}
		}
	} );

	it( 'shuffles the entries on every render', () => {
		const body = findSkill( 'visual-design' )!.body;
		expect( renderDesignCatalogIndex( body, seededRandom( 1 ) ) ).not.toBe(
			renderDesignCatalogIndex( body, seededRandom( 2 ) )
		);
	} );
} );

describe( 'drawDesignEntries', () => {
	it( 'draws directions from the catalog minus misfits, with a light and a dark one among four', () => {
		const directions = loadDesignCatalog( 'directions' );
		const dark = directions.filter( ( entry ) => entry.ground === 'dark' );
		const excluded = directions
			.filter( ( entry ) => entry.ground === 'light' )
			.slice( 0, 5 )
			.map( ( entry ) => entry.name );
		for ( let seed = 1; seed <= 20; seed++ ) {
			const drawn = drawDesignEntries(
				{ kind: 'directions', count: 4, excluded },
				seededRandom( seed )
			);
			expect( new Set( drawn ).size ).toBe( 4 );
			expect( drawn.some( ( entry ) => excluded.includes( entry.name ) ) ).toBe( false );
			expect( drawn.filter( ( entry ) => dark.includes( entry ) ).length ).toBeGreaterThan( 0 );
			expect( drawn.filter( ( entry ) => ! dark.includes( entry ) ).length ).toBeGreaterThan( 0 );
		}
		expect( () =>
			drawDesignEntries( {
				kind: 'directions',
				count: 1,
				excluded: directions.slice( 3 ).map( ( entry ) => entry.name ),
			} )
		).toThrow( 'Only 3 directions are left' );
	} );

	it( 'rules out a misspelt direction, and ignores one the catalog lacks', () => {
		const names = loadDesignCatalog( 'directions' ).map( ( entry ) => entry.name );
		const excluded = names
			.filter( ( name ) => name !== 'Boarding pass' )
			.slice( 6 )
			.concat( 'Boardpass', 'Neon Cyberpunk', 'Broadsheet' );
		const drawn = Array.from( { length: 50 }, ( _, seed ) =>
			drawDesignEntries( { kind: 'directions', count: 1, excluded }, seededRandom( seed ) )
		).flat();
		expect( drawn.map( ( entry ) => entry.name ) ).not.toContain( 'Boarding pass' );
	} );

	it( 'returns named directions as they are', () => {
		const [ named ] = loadDesignCatalog( 'directions' );
		expect( drawDesignEntries( { kind: 'directions', count: 1, chosen: [ named.name ] } ) ).toEqual(
			[ named ]
		);
		expect( () =>
			drawDesignEntries( { kind: 'directions', count: 4, chosen: [ named.name ] } )
		).toThrow( 'Pass the 4 named directions' );
		expect( () =>
			drawDesignEntries( { kind: 'directions', count: 1, chosen: [ 'Vaporwave' ] } )
		).toThrow( 'design it from the brief' );
	} );

	it( 'keeps up to two chosen layouts and draws the rest at random from those not shown yet', () => {
		const [ first, second, third ] = loadDesignCatalog( 'layouts' );
		const entries = drawDesignEntries(
			{ kind: 'layouts', count: 4, chosen: [ first.name, second.name, third.name ] },
			seededRandom( 5 )
		);
		expect( new Set( entries ).size ).toBe( 4 );
		expect( entries ).toEqual( expect.arrayContaining( [ first, second ] ) );
		expect( drawDesignEntries( { kind: 'layouts', count: 1, chosen: [ third.name ] } ) ).toEqual( [
			third,
		] );
		const shown = loadDesignCatalog( 'layouts' )
			.slice( 0, -4 )
			.map( ( entry ) => entry.name );
		expect( drawDesignEntries( { kind: 'layouts', count: 4, shown } ) ).toEqual(
			expect.arrayContaining( loadDesignCatalog( 'layouts' ).slice( -4 ) )
		);
		expect( () =>
			drawDesignEntries( { kind: 'layouts', count: 4, chosen: [ first.name ], shown } )
		).toThrow( 'Already shown' );
	} );
} );
