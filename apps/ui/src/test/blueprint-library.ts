export type GalleryEntry = {
	[ key: string ]: unknown;
	slug: string;
	blueprint: { [ key: string ]: unknown; meta?: { categories?: string[] }; steps?: unknown[] };
};

export function blueprintLibraryResponse( url: RequestInfo | URL, blueprints: GalleryEntry[] ) {
	const names = Array.from(
		new Set( [
			'Studio',
			...blueprints.flatMap( ( entry ) => entry.blueprint.meta?.categories ?? [] ),
		] )
	);
	const terms = names.map( ( name, index ) => ( {
		ID: index + 1,
		name,
		slug: name.toLowerCase(),
		parent: index ? 1 : 0,
	} ) );
	if ( String( url ).includes( '/taxonomies/' ) )
		return Response.json( { found: terms.length, terms } );
	if ( String( url ).includes( '/wp/v2/' ) ) {
		return Response.json(
			blueprints.map( ( entry ) => ( {
				slug: entry.slug,
				'blueprint-category': terms
					.filter(
						( term ) => term.parent === 0 || entry.blueprint.meta?.categories?.includes( term.name )
					)
					.map( ( term ) => term.ID ),
			} ) )
		);
	}
	return Response.json( { blueprints } );
}
