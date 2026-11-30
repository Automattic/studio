import { z } from 'zod';

const id = z.string().min( 1 );
const name = z.string().trim().min( 1 );
export const sidebarSectionsSchema = z.array(
	z.object( { id, name: z.string().min( 1 ), siteIds: z.array( z.string() ) } )
);

export const sidebarSectionChangeSchema = z.discriminatedUnion( 'type', [
	z.object( {
		type: z.literal( 'create' ),
		sectionId: id,
		name,
		siteId: id.optional(),
		siteIds: z.array( id ).optional(),
	} ),
	z.object( { type: z.literal( 'rename' ), sectionId: id, name } ),
	z.object( { type: z.literal( 'delete' ), sectionId: id } ),
	z.object( { type: z.literal( 'moveSite' ), siteId: id, sectionId: id.optional() } ),
	z.object( {
		type: z.literal( 'moveSites' ),
		siteIds: z.array( id ).min( 1 ),
		sectionId: id.optional(),
	} ),
	z.object( { type: z.literal( 'reorder' ), sectionIds: z.array( id ) } ),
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
	change: SidebarSectionChange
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
				change.siteIds ?? ( change.siteId ? [ change.siteId ] : [] ),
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
		case 'moveSite':
		case 'moveSites':
			if (
				change.sectionId &&
				! sidebarSections.some( ( section ) => section.id === change.sectionId )
			) {
				return { sidebarSections, sidebarPins };
			}
			return placeSites(
				sidebarSections,
				sidebarPins,
				change.type === 'moveSite' ? [ change.siteId ] : change.siteIds,
				change.sectionId
			);
		case 'reorder': {
			const order = new Map(
				change.sectionIds.map( ( sectionId, index ) => [ sectionId, index ] )
			);
			return {
				sidebarSections: [ ...sidebarSections ].sort(
					( a, b ) =>
						( order.get( a.id ) ?? change.sectionIds.length ) -
						( order.get( b.id ) ?? change.sectionIds.length )
				),
				sidebarPins,
			};
		}
	}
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
