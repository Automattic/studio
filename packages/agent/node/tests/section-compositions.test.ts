import { drawPageCompositions, type SectionKind } from '@studio/agent/core/section-compositions';
import { composeSectionsTool } from '@studio/agent/core/tools/compose-sections';

const section = ( name: string, kind: SectionKind = 'content' ) => ( {
	name,
	kind,
	job: `Job of ${ name }`,
	content: `Content of ${ name }`,
} );
const home = [ 'A', 'B', 'C', 'D' ].map( ( name ) => section( name ) );

async function compose( layout: string, sections = home, short?: boolean ) {
	const result = await composeSectionsTool.handler(
		{ layout, pages: [ { page: 'Home', sections } ], short } as never,
		{} as never
	);
	return ( result.content[ 0 ] as { text: string } ).text;
}

describe( 'drawPageCompositions', () => {
	it( 'composes every other section, at most three, never the same way twice', () => {
		for ( let run = 0; run < 20; run++ ) {
			const drawn = drawPageCompositions( Array( 9 ).fill( 'content' ), new Set() );
			expect( drawn.some( ( composition, i ) => composition && drawn[ i + 1 ] ) ).toBe( false );
			const names = drawn.flatMap( ( composition ) => composition?.name ?? [] );
			expect( names ).toHaveLength( 3 );
			expect( new Set( names ).size ).toBe( 3 );
		}
	} );

	it( 'uses the compositions made for a kind of section, and always for the footer', () => {
		const [ shop, footer ] = drawPageCompositions( [ 'commerce', 'footer' ], new Set() );
		expect( shop?.name ).toBe( 'selection shelf' );
		expect( footer?.name ).toBe( 'chrome band' );
	} );
} );

describe( 'compose_sections', () => {
	it( 'draws compositions where the layout leaves its sections open', async () => {
		const text = await compose( 'Stacked bands' );
		expect( text.match( /^Composition: /gm ) ).toHaveLength( 2 );
		expect( text ).toContain( 'fills one band' );
	} );

	it( 'leaves every section to a layout that shapes them itself', async () => {
		expect( await compose( 'Broadsheet' ) ).not.toContain( 'Composition: ' );
	} );

	it( 'sends a thin home page back, unless the user asked for one', async () => {
		await expect( compose( 'Collage', home.slice( 0, 2 ) ) ).rejects.toThrow( 'at least 4' );
		await expect( compose( 'Collage', home.slice( 0, 2 ), true ) ).resolves.toContain( 'Plain.' );
	} );

	it( 'does not count the footer as a section of the home page', async () => {
		const footer = section( 'Footer', 'footer' );
		await expect( compose( 'Collage', [ ...home.slice( 0, 3 ), footer ] ) ).rejects.toThrow(
			'3 sections below its hero, not counting the footer'
		);
		await expect( compose( 'Collage', [ ...home, footer ] ) ).resolves.toContain( 'Footer' );
	} );
} );
