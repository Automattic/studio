import { z } from 'zod';
import { sortSites } from '../sort-sites';
import { SIDEBAR_CHAT_SORTS, SIDEBAR_SITE_SORTS } from './preferences';
import type { SidebarChatSort, SidebarSiteSort } from './preferences';

const id = z.string().min( 1 );
const name = z.string().trim().min( 1 );
export const sidebarSiteNameChangeSchema = z.object( { siteId: id, name: name.nullable() } );
export type SidebarSiteNameChange = z.infer< typeof sidebarSiteNameChangeSchema >;

export function applySidebarSiteNameChange(
	names: Record< string, string > | undefined,
	{ siteId, name }: SidebarSiteNameChange
) {
	const next = { ...names };
	if ( name === null ) delete next[ siteId ];
	else next[ siteId ] = name;
	return next;
}

export const sidebarSectionsSchema = z.array(
	z.object( {
		id,
		name: z.string().min( 1 ),
		siteIds: z.array( z.string() ),
		siteSort: z.enum( SIDEBAR_SITE_SORTS ).optional().catch( undefined ),
		chatSort: z.enum( SIDEBAR_CHAT_SORTS ).optional().catch( undefined ),
	} )
);

const DEFAULT_SECTION_SORT = { siteSort: 'manual', chatSort: 'updated' } as const;

const reorderSite = z.object( {
	type: z.literal( 'reorderSite' ),
	siteId: id,
	sectionId: id.optional(),
	order: z.array( id ).min( 2 ),
	workspaceOrder: z.array( id ).optional(),
	siteIds: z.array( id ).min( 2 ).optional(),
	grouped: z.literal( true ).optional(),
	insertion: z.object( { anchorSiteId: id, position: z.enum( [ 'before', 'after' ] ) } ).optional(),
} );

const sidebarSectionEditSchema = z.discriminatedUnion( 'type', [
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
	z.object( {
		type: z.literal( 'setSort' ),
		sectionId: id,
		siteSort: z.enum( SIDEBAR_SITE_SORTS ).optional(),
		chatSort: z.enum( SIDEBAR_CHAT_SORTS ).optional(),
	} ),
	z.object( { type: z.literal( 'resetSorts' ) } ),
	z.object( {
		type: z.literal( 'reorderChats' ),
		siteId: id,
		chatIds: z.array( id ),
		order: z.array( id ).min( 2 ),
	} ),
	...sidebarSectionEditSchema.options,
] );

export type SidebarSection = z.infer< typeof sidebarSectionsSchema >[ number ];
export type SidebarSectionChange = z.infer< typeof sidebarSectionChangeSchema >;

export function withSidebarSectionSorts(
	sections: SidebarSection[],
	siteSort: SidebarSiteSort,
	chatSort: SidebarChatSort
) {
	return sections.map( ( section ) => ( {
		...section,
		siteSort: section.siteSort ?? siteSort,
		chatSort: section.chatSort ?? chatSort,
	} ) );
}

export function mergeVisibleOrder( ids: string[], moved: string[] ) {
	const visible = new Set( moved );
	let next = 0;
	return ids.map( ( id ) => ( visible.has( id ) ? moved[ next++ ] : id ) );
}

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
	change: Exclude< SidebarSectionChange, { type: 'reorderSite' | 'reorderChats' } >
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
				[
					...sidebarSections,
					{ id: change.sectionId, name: change.name, siteIds: [], ...DEFAULT_SECTION_SORT },
				],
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
		case 'setSort':
			return {
				sidebarSections: setSectionSort( sidebarSections, change.sectionId, {
					...( change.siteSort && { siteSort: change.siteSort } ),
					...( change.chatSort && { chatSort: change.chatSort } ),
				} ),
				sidebarPins,
			};
		case 'resetSorts':
			return {
				sidebarSections: sidebarSections.map( ( section ) => ( {
					...section,
					...DEFAULT_SECTION_SORT,
				} ) ),
				sidebarPins,
			};
	}
}

function setSectionSort(
	sections: SidebarSection[],
	sectionId: string,
	sort: Pick< SidebarSection, 'siteSort' | 'chatSort' >
) {
	return sections.map( ( section ) =>
		section.id === sectionId ? { ...section, ...sort } : section
	);
}

function manualSiteSort( sections: SidebarSection[], sectionId: string | undefined ) {
	return sectionId
		? { sidebarSections: setSectionSort( sections, sectionId, { siteSort: 'manual' } ) }
		: { sidebarSiteSort: 'manual' as const };
}

export function applySidebarChatOrder(
	sections: SidebarSection[],
	pins: string[],
	savedOrder: Record< string, string[] >,
	change: Extract< SidebarSectionChange, { type: 'reorderChats' } >
) {
	const { siteId, order, chatIds } = change;
	const ranks = [ ...new Set( [ ...( savedOrder[ siteId ] ?? [] ), ...chatIds, ...order ] ) ];
	const section = pins.includes( `site:${ siteId }` )
		? undefined
		: sections.find( ( item ) => item.siteIds.includes( siteId ) );
	return {
		sidebarChatOrder: {
			...savedOrder,
			[ siteId ]: mergeVisibleOrder( ranks, [ ...new Set( order ) ] ),
		},
		...( section
			? { sidebarSections: setSectionSort( sections, section.id, { chatSort: 'manual' } ) }
			: { sidebarChatSort: 'manual' as const } ),
	};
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
	return { ...placement, ...manualSiteSort( placement?.sidebarSections ?? sections, sectionId ) };
}

// Remote and local site IDs share an order. Apply only the moved ID under the config lock.
export function applyWorkspaceSiteOrder(
	sections: SidebarSection[],
	pins: string[],
	savedOrder: string[] | undefined,
	change: z.infer< typeof reorderSite >,
	manual: boolean
) {
	const { sectionId, siteId, siteIds = [ siteId ], insertion, order, workspaceOrder = [] } = change;
	const moved = new Set( siteIds );
	const sectionOf = ( id: string ) =>
		sections.find( ( section ) => section.siteIds.includes( id ) )?.id;
	const isMember = ( id: string ) =>
		sectionOf( id ) === sectionId && ! pins.includes( 'site:' + id );
	const movedIndex = order.indexOf( siteId );
	if (
		( sectionId && ! sections.some( ( section ) => section.id === sectionId ) ) ||
		movedIndex === -1 ||
		new Set( order ).size !== order.length ||
		! moved.has( siteId ) ||
		moved.size !== siteIds.length ||
		siteIds.some(
			( id ) =>
				! order.includes( id ) ||
				pins.includes( 'site:' + id ) ||
				( ! insertion && ! isMember( id ) ) ||
				sectionOf( id ) !== sectionOf( siteId )
		) ||
		( insertion && ( moved.has( insertion.anchorSiteId ) || ! isMember( insertion.anchorSiteId ) ) )
	) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}

	const ranks = [ ...new Set( [ ...( savedOrder ?? [] ), ...workspaceOrder ] ) ];
	const placement = insertion ? placeSites( sections, pins, siteIds, sectionId ) : undefined;
	const visibleOrder = order.filter( isMember );
	const visible = new Set( visibleOrder );
	if ( order.some( ( id ) => ! ranks.includes( id ) ) ) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}
	// Grouped rows project all visible places into a single order.
	const base = manual && ! change.grouped ? ranks : mergeVisibleOrder( ranks, visibleOrder );
	const scope = insertion ? base : base.filter( ( id ) => visible.has( id ) );
	const remaining = scope.filter( ( id ) => ! moved.has( id ) );
	const anchor =
		insertion?.anchorSiteId ??
		order.slice( movedIndex + 1 ).find( ( id ) => visible.has( id ) && ! moved.has( id ) );
	const anchorIndex = anchor === undefined ? remaining.length : remaining.indexOf( anchor );
	if ( anchorIndex < 0 || ! ranks.includes( siteId ) ) {
		throw new Error( 'The sites in this section changed while reordering.' );
	}
	remaining.splice( anchorIndex + ( insertion?.position === 'after' ? 1 : 0 ), 0, ...siteIds );
	let index = 0;
	return {
		...placement,
		sidebarSiteOrder: insertion
			? remaining
			: ranks.map( ( id ) => ( visible.has( id ) ? remaining[ index++ ] : id ) ),
		...manualSiteSort( placement?.sidebarSections ?? sections, sectionId ),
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
