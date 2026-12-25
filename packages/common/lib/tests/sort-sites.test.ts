/**
 * @vitest-environment node
 */
// To run tests, execute `npm run test -- common/lib/tests/sort-sites.test.ts` from the root directory
import { firstSite, sortSites } from '@studio/common/lib/sort-sites';

describe( 'sortSites', () => {
	it( 'should sort sites by name in ascending order', () => {
		const sites = [ { name: 'Tristan' }, { name: 'Arthur' }, { name: 'Lancelot' } ];

		const sortedSites = sortSites( sites );

		expect( sortedSites.map( ( site ) => site.name ) ).toEqual( [
			'Arthur',
			'Lancelot',
			'Tristan',
		] );
	} );

	it( 'should sort sites by sortOrder when available', () => {
		const sites = [
			{ name: 'Charlie', sortOrder: 3000 },
			{ name: 'Alpha', sortOrder: 1000 },
			{ name: 'Bravo', sortOrder: 2000 },
		];

		const sortedSites = sortSites( sites );

		expect( sortedSites.map( ( site ) => site.name ) ).toEqual( [ 'Alpha', 'Bravo', 'Charlie' ] );
	} );

	it( 'should prioritize sortOrder over name', () => {
		const sites = [
			{ name: 'Zulu', sortOrder: 3000 },
			{ name: 'Charlie' },
			{ name: 'Alpha', sortOrder: 1000 },
			{ name: 'Bravo' },
			{ name: 'Beta', sortOrder: 2000 },
		];

		const sortedSites = sortSites( sites );

		expect( sortedSites.map( ( site ) => site.name ) ).toEqual( [
			'Alpha',
			'Beta',
			'Zulu',
			'Bravo',
			'Charlie',
		] );
	} );
} );

describe( 'firstSite', () => {
	it( 'returns no site for an empty workspace', () => {
		expect( firstSite( [] ) ).toBeUndefined();
	} );

	it( 'keeps the earliest equal name and leaves the source order intact', () => {
		const sites = Object.freeze( [ { name: 'Site 10' }, { name: 'Site 2' }, { name: 'Site 02' } ] );
		expect( firstSite( sites ) ).toBe( sites[ 1 ] );
		expect( sortSites( [ ...sites ] ) ).toEqual( [ sites[ 1 ], sites[ 2 ], sites[ 0 ] ] );
	} );

	it( 'uses numeric name order to break ties in the saved order', () => {
		const sites = [
			{ name: 'Site 1' },
			{ name: 'Site 10', sortOrder: 5 },
			{ name: 'Site 2', sortOrder: 5 },
			{ name: 'Site 1', sortOrder: 20 },
		];
		expect( firstSite( sites ) ).toBe( sites[ 2 ] );
		expect( firstSite( sites ) ).toBe( sortSites( [ ...sites ] )[ 0 ] );
	} );
} );
