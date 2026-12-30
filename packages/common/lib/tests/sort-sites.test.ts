/**
 * @vitest-environment node
 */
// To run tests, execute `npm run test -- common/lib/tests/sort-sites.test.ts` from the root directory
import { sortSites } from '@studio/common/lib/sort-sites';

describe( 'sortSites', () => {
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
