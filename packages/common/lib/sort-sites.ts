type SortableSite = { name: string; sortOrder?: number };

function createSiteComparator() {
	const MAX = Number.MAX_SAFE_INTEGER;
	let collator: Intl.Collator | undefined;
	return ( a: SortableSite, b: SortableSite ) => {
		const byOrder = ( a.sortOrder ?? MAX ) - ( b.sortOrder ?? MAX );
		if ( byOrder ) return byOrder;

		collator ??= new Intl.Collator( undefined, { numeric: true } );
		return collator.compare( a.name, b.name );
	};
}

export function sortSites< T extends SortableSite >( sites: T[] ): T[] {
	return sites.sort( createSiteComparator() );
}

export function firstSite< T extends SortableSite >( sites: readonly T[] ): T | undefined {
	if ( ! sites.length ) return undefined;

	const compare = createSiteComparator();
	return sites.reduce( ( first, site ) => ( compare( site, first ) < 0 ? site : first ) );
}
