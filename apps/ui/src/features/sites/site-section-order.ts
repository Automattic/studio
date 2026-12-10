export const mainSiteGroupId = ( live: boolean ) => ( live ? 'remote' : 'sites' );
export const customGroupId = ( sectionId: string ) => `custom-${ sectionId }`;

export function getSiteGroupIds( defaultIds: string[], groupOrder: string[] = [] ) {
	const ids = [ ...new Set( groupOrder ) ].filter( ( id ) => defaultIds.includes( id ) );
	// A group the saved order doesn't name yet follows its predecessor in the default order.
	defaultIds.forEach( ( id, index ) => {
		if ( ! ids.includes( id ) ) ids.splice( ids.indexOf( defaultIds[ index - 1 ] ) + 1, 0, id );
	} );
	return ids;
}
