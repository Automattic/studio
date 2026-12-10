import { z } from 'zod';
import { sortSites } from '../sort-sites';

const id = z.string().min( 1 );
const name = z.string().trim().min( 1 );
export const sidebarSectionsSchema = z.array(
	z.object( { id, name: z.string().min( 1 ), siteIds: z.array( z.string() ) } )
);

const reorderSite = z.object( {
	type: z.literal( 'reorderSite' ),
	siteId: id,
	sectionId: id.optional(),
	order: z.array( id ).min( 2 ),
	workspaceOrder: z.array( id ).optional(),
	insertion: z.object( { anchorSiteId: id, position: z.enum( [ 'before', 'after' ] ) } ).optional(),
} );

export const sidebarSectionEditSchema = z.discriminatedUnion( 'type', [
	z.object( {
		type: z.literal( 'create' ),
		sectionId: id,
		name,
		siteIds: z.array( id ).optional(),
	} ),
	z.object( { type: z.literal( 'rename' ), sectionId: id, name } ),
	z.object( { type: z.literal( 'delete' ), sectionId: id } ),
	z.object( {
		type: z.literal( 'moveSites' ),
		siteIds: z.array( id ).min( 1 ),
		sectionId: id.optional(),
	} ),
] );

export const sidebarSectionChangeSchema = z.discriminatedUnion( 'type', [
	reorderSite,
	...sidebarSectionEditSchema.options,
] );

export type SidebarSection = z.infer< typeof sidebarSectionsSchema >[ number ];
export type SidebarSectionChange = z.infer< typeof sidebarSectionChangeSchema >;

export function hasSidebarSectionName(
	sections: SidebarSection[],
	name: string,
	exceptId?: string
): boolean {
	const normalized = name.trim().toLowerCase();
	return sections.some(
		( section ) => section.id !== exceptId && section.name.trim().toLowerCase() === normalized
	);
}

export function applySidebarSectionChange(
	sidebarSections: SidebarSection[],
	sidebarPins: string[],
	change: Exclude< SidebarSectionChange, { type: 'reorderSite' } >
) {
	switch ( change.type ) {
		case 'create':
			if ( sidebarSections.some( ( section ) => section.id === change.sectionId ) ) {
				return { sidebarSections, sidebarPins };
			}
			if ( hasSidebarSectionName( sidebarSections, change.name ) ) {
				throw new Error( 'A section with this name already exists.' );
			}
			return placeSites(
				[ ...sidebarSections, { id: change.sectionId, name: change.name, siteIds: [] } ],
				sidebarPins,
				change.siteIds ?? [],
				change.sectionId
			);
		case 'rename':
			if ( hasSidebarSectionName( sidebarSections, change.name, change.sectionId ) ) {
				throw new Error( 'A section with this name already exists.' );
			}
			return {
				sidebarSections: sidebarSections.map( ( section ) =>
					section.id === change.sectionId ? { ...section, name: change.name } : section
				),
				sidebarPins,
			};
		case 'delete':
			return {
				sidebarSections: sidebarSections.filter( ( section ) => section.id !== change.sectionId ),
				sidebarPins,
			};
		case 'moveSites':
			if (
				change.sectionId &&
				! sidebarSections.some( ( section ) => section.id === change.sectionId )
			) {
				return { sidebarSections, sidebarPins };
			}
			return placeSites( sidebarSections, sidebarPins, change.siteIds, change.sectionId );
	}
}

// The caller holds the config lock so manual sorting and the new ranks are saved together.
export function applySidebarSiteOrder(
	sites: { id: string; name: string; sortOrder?: number }[],
	sections: SidebarSection[],
	pins: string[],
	change: z.infer< typeof reorderSite >,
	manual: boolean
) {
	const { siteId, sectionId, order, insertion } = change;
	if ( insertion && sectionId && ! sections.some( ( section ) => section.id === sectionId ) ) {
		throw new Error( 'The destination section no longer exists.' );
	}
	const placement = insertion ? placeSites( sections, pins, [ siteId ], sectionId ) : undefined;
	const sectionBySite = new Map(
		( placement?.sidebarSections ?? sections ).flatMap( ( section ) =>
			section.siteIds.map( ( id ) => [ id, section.id ] as const )
		)
	);
	const pinned = new Set( placement?.sidebarPins ?? pins );
	const sorted = sortSites( [ ...sites ] );
	const members = sorted.filter(
		( site ) => sectionBySite.get( site.id ) === sectionId && ! pinned.has( 'site:' + site.id )
	);
	const byId = new Map( members.map( ( site ) => [ site.id, site ] ) );
	if (
		! byId.has( siteId ) ||
		( insertion &&
			( insertion.anchorSiteId === siteId || ! byId.has( insertion.anchorSiteId ) ) ) ||
		( ! ( manual && insertion ) &&
			( order.length !== members.length ||
				new Set( order ).size !== order.length ||
				order.some( ( id ) => ! byId.has( id ) ) ) )
	) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}

	// Under manual sorting, a concurrent move of another site keeps its relative position.
	let orderedIds = order;
	if ( manual || insertion ) {
		const anchorId = insertion?.anchorSiteId ?? order[ order.indexOf( siteId ) + 1 ];
		orderedIds = ( manual ? members.map( ( site ) => site.id ) : order ).filter(
			( id ) => id !== siteId
		);
		const index = anchorId === undefined ? orderedIds.length : orderedIds.indexOf( anchorId );
		orderedIds.splice( index + ( insertion?.position === 'after' ? 1 : 0 ), 0, siteId );
	}
	let index = 0;
	sorted.forEach( ( site, slot ) => {
		const item = byId.has( site.id ) ? byId.get( orderedIds[ index++ ] )! : site;
		item.sortOrder = ( slot + 1 ) * 1000;
	} );
	return { ...placement, sidebarSiteSort: 'manual' as const };
}

// Remote and local site IDs share an order. Apply only the moved ID under the config lock.
export function applyWorkspaceSiteOrder(
	sections: SidebarSection[],
	pins: string[],
	savedOrder: string[] | undefined,
	change: z.infer< typeof reorderSite >,
	manual: boolean
) {
	const { sectionId, siteId, insertion, order, workspaceOrder = [] } = change;
	const sectionOf = ( id: string ) =>
		sections.find( ( section ) => section.siteIds.includes( id ) )?.id;
	const isMember = ( id: string ) =>
		sectionOf( id ) === sectionId && ! pins.includes( 'site:' + id );
	const movedIndex = order.indexOf( siteId );
	if (
		( sectionId && ! sections.some( ( section ) => section.id === sectionId ) ) ||
		movedIndex === -1 ||
		new Set( order ).size !== order.length ||
		pins.includes( 'site:' + siteId ) ||
		( ! insertion && ! isMember( siteId ) ) ||
		( insertion && ( insertion.anchorSiteId === siteId || ! isMember( insertion.anchorSiteId ) ) )
	) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}

	const ranks = [
		...new Set( [
			...( manual ? savedOrder ?? [] : [] ),
			...workspaceOrder,
			...( savedOrder ?? [] ),
		] ),
	];
	const placement = insertion ? placeSites( sections, pins, [ siteId ], sectionId ) : undefined;
	const visible = new Set( order.filter( isMember ) );
	const scope = insertion ? ranks : ranks.filter( ( id ) => visible.has( id ) );
	const remaining = scope.filter( ( id ) => id !== siteId );
	const anchor =
		insertion?.anchorSiteId ?? order.slice( movedIndex + 1 ).find( ( id ) => visible.has( id ) );
	const anchorIndex = anchor === undefined ? remaining.length : remaining.indexOf( anchor );
	if ( anchorIndex < 0 || ! ranks.includes( siteId ) ) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}
	remaining.splice( anchorIndex + ( insertion?.position === 'after' ? 1 : 0 ), 0, siteId );
	let index = 0;
	return {
		...placement,
		sidebarSiteOrder: insertion
			? remaining
			: ranks.map( ( id ) => ( visible.has( id ) ? remaining[ index++ ] : id ) ),
		sidebarSiteSort: 'manual' as const,
	};
}

function placeSites(
	sidebarSections: SidebarSection[],
	sidebarPins: string[],
	siteIds: string[],
	sectionId: string | undefined
) {
	if ( ! siteIds.length ) return { sidebarSections, sidebarPins };
	const moved = new Set( siteIds );
	const movedPins = new Set( siteIds.map( ( id ) => `site:${ id }` ) );
	return {
		sidebarSections: sidebarSections.map( ( section ) => ( {
			...section,
			siteIds:
				section.id === sectionId
					? [ ...new Set( [ ...section.siteIds, ...siteIds ] ) ]
					: section.siteIds.filter( ( member ) => ! moved.has( member ) ),
		} ) ),
		sidebarPins: sidebarPins.filter( ( pin ) => ! movedPins.has( pin ) ),
	};
}
