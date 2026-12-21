import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Type } from 'typebox';
import {
	DESIGN_CATALOGS,
	DESIGN_OPTIONS,
	drawDesignEntries,
	findDesignEntry,
	loadDesignCatalog,
	MAX_CHOSEN_LAYOUTS,
	MIN_DRAW_POOL,
} from '@studio/agent/core/design-catalog';
import {
	recordDesignTracksEvent,
	type DesignTracksContext,
} from '@studio/agent/core/design-tracks';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

// Without a question tool (MCP, non-interactive runs) there is nobody to pick,
// so the schema offers a single entry and a stray `options: 4` is coerced.
export function createPickDesignTool( {
	canAskUser,
	recommendFirst = false,
	tracks,
}: {
	canAskUser: boolean;
	recommendFirst?: boolean;
	tracks?: DesignTracksContext;
} ) {
	const shown = { directions: [] as string[], layouts: [] as string[] };
	return defineTool(
		'pick_design',
		canAskUser
			? `Returns entries from one catalog of the visual-design skill (load it first: names must match its catalogs exactly), each with its full notes: "directions" for the look, "layouts" for the page structure. \`options\` is how many come back: \`options: ${ DESIGN_OPTIONS }\` for the user to pick from, \`options: 1\` to build directly. Directions are drawn at random from the whole catalog, with at least one light and one dark among several: list in \`exclude\` the ones that clearly do not suit this site, keeping at least ${ MIN_DRAW_POOL }. Pass directions in \`chosen\` only when the brief, a reference site, or the user names them; they come back as they are. Layouts mix yours with chance: up to ${ MAX_CHOSEN_LAYOUTS } in \`chosen\`, and the rest are drawn at random. ${
					recommendFirst
						? 'For several layouts, put your best match first in chosen. It stays first as the recommendation. For several directions, choose your recommendation from the returned entries and present it first.'
						: 'Layouts are shuffled so the user cannot tell which is which.'
			  } Call once per catalog, and again only when the user asks for other options: what they have seen is left out until the catalog runs low. Build what is returned or picked.`
			: 'Returns one entry from one catalog of the visual-design skill (load it first: names must match its catalogs exactly), with its full notes: "directions" for the look, "layouts" for the page structure. The user cannot be asked in this session, so there is nothing to pick from: build what is returned. For directions, list in `exclude` the ones that clearly do not suit this site, and one is drawn at random from the rest; pass one in `chosen` only when the brief or a reference site names it. For layouts, pass one in `chosen` only when the brief names it or a reference site points to it; otherwise one is drawn at random. Call once per catalog.',
		{
			catalog: Type.Union( [ Type.Literal( 'directions' ), Type.Literal( 'layouts' ) ], {
				description: '"directions" for the look, "layouts" for the page structure.',
			} ),
			options: canAskUser
				? Type.Integer( {
						minimum: 1,
						maximum: DESIGN_OPTIONS,
						description: `How many entries come back: ${ DESIGN_OPTIONS } when the user will pick one, 1 when they will not.`,
				  } )
				: Type.Literal( 1, { description: 'Always 1: the user cannot be asked in this session.' } ),
			chosen: Type.Optional(
				Type.Array(
					Type.Object( {
						name: Type.String( { description: 'Catalog entry name, verbatim.' } ),
						reason: Type.String( { description: 'One line on why it suits the site.' } ),
					} ),
					{
						maxItems: DESIGN_OPTIONS,
						description: `Your entries: the named directions, or up to ${ MAX_CHOSEN_LAYOUTS } layouts.`,
					}
				)
			),
			exclude: Type.Optional(
				Type.Array( Type.String(), {
					description:
						'Directions only: catalog names, verbatim, that clearly do not suit this site; the draw skips them.',
				} )
			),
		},
		async ( args, { host } ) => {
			const count = canAskUser ? args.options : 1;
			const seen = canAskUser ? shown[ args.catalog ] : [];
			const isRedraw = seen.length > 0;
			if ( loadDesignCatalog( args.catalog ).length - seen.length < count ) {
				seen.length = 0;
			}
			const entries = drawDesignEntries( {
				kind: args.catalog,
				count,
				chosen: args.chosen?.map( ( entry ) => entry.name ),
				excluded: args.exclude,
				shown: seen,
				recommendFirst,
			} );
			seen.push( ...entries.map( ( entry ) => entry.name ) );
			const chosen = new Set(
				args.chosen?.map( ( entry ) => findDesignEntry( args.catalog, entry.name )?.name )
			);
			const drawId = crypto.randomUUID();
			for ( const [ index, entry ] of entries.entries() ) {
				await recordDesignTracksEvent( host, TRACKS_EVENTS.CODE_DESIGN_OPTION_PROPOSED, tracks, {
					catalog: args.catalog,
					option: entry.name,
					position: index + 1,
					is_chosen: chosen.has( entry.name ),
					options_count: entries.length,
					is_redraw: isRedraw,
					draw_id: drawId,
				} );
			}
			const { label } = DESIGN_CATALOGS[ args.catalog ];
			const sections = entries.map(
				( entry, index ) =>
					`${ entries.length > 1 ? `Option ${ index + 1 }\n\n` : '' }${ label }: ${ entry.name }\n${
						entry.description
					}\n\n${ entry.details }`
			);
			if ( ! canAskUser && args.options !== 1 ) {
				sections.push(
					'The user cannot be asked in this session, so one entry came back instead of options to pick from. Build it.'
				);
			}
			return textResult( sections.join( '\n\n---\n\n' ) );
		},
		{ annotations: READ_ONLY }
	);
}

export const pickDesignTool = createPickDesignTool( { canAskUser: false } );
