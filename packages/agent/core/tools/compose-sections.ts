import { Type } from 'typebox';
import { findDesignEntry } from '@studio/agent/core/design-catalog';
import {
	COMPOSITION_RULES,
	drawPageCompositions,
	SECTION_KINDS,
} from '@studio/agent/core/section-compositions';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

const MIN_HOME_SECTIONS = 4;

export const composeSectionsTool = defineTool(
	'compose_sections',
	`Returns how to arrange the planned sections of a site: some get a composition drawn at random, the others stay plain, and in a layout that shapes every section itself all of them follow the layout. Call it once, after the layout is settled and the content is planned, with every page in order, the home page first with at least ${ MIN_HOME_SECTIONS } sections below its hero, not counting the footer. Leave out headers and heroes, which the layout shapes. Build each section as returned.`,
	{
		layout: Type.String( { description: 'The settled layout: its catalog name, verbatim.' } ),
		pages: Type.Array(
			Type.Object( {
				page: Type.String( { description: 'The page, such as "Home".' } ),
				sections: Type.Array(
					Type.Object( {
						name: Type.String(),
						job: Type.String( {
							description:
								'What this section does for the visitor that no other section does, in one line.',
						} ),
						content: Type.String( {
							description:
								'What the section holds: its items by name, the details each one has, its images, and its link. A heading, one sentence, and a link is not a section: merge it into another.',
						} ),
						kind: Type.Union(
							SECTION_KINDS.map( ( kind ) => Type.Literal( kind ) ),
							{
								description:
									'What the section is built around: "content" for text and images, "form", "interactive" for tabs, toggles, or an accordion, "calculator", "commerce" for things to buy or choose between, "embed" for a map or a video, or "footer", passed once, on the home page.',
							}
						),
					} )
				),
			} ),
			{ minItems: 1 }
		),
		short: Type.Optional(
			Type.Boolean( { description: 'True only when the user asked for a short home page.' } )
		),
	},
	async ( { layout, pages, short } ) => {
		const homeSections = pages[ 0 ].sections.filter( ( { kind } ) => kind !== 'footer' ).length;
		if ( ! short && homeSections < MIN_HOME_SECTIONS ) {
			throw new Error(
				`${ pages[ 0 ].page } has ${ homeSections } sections below its hero, not counting the footer; plan at least ${ MIN_HOME_SECTIONS }, each with a job and content of its own. Use what the other pages hold, such as a few items from the menu with their details, and never invent facts about the business.`
			);
		}
		const entry = findDesignEntry( 'layouts', layout );
		const isOpen = ! entry || Boolean( entry.compositions );
		const drawn = new Set< string >();
		const plans = pages.map( ( { page, sections } ) => {
			const compositions = isOpen
				? drawPageCompositions(
						sections.map( ( { kind } ) => kind ),
						drawn
				  )
				: [];
			return [
				`# ${ page }`,
				...sections.map( ( { name, job, content }, index ) => {
					const composition = compositions[ index ];
					const arrangement = composition
						? `Composition: ${ composition.name }. ${ composition.brief }`
						: isOpen
						? 'Plain.'
						: 'Arranged by the layout.';
					return `${ name }\nJob: ${ job }\nContent: ${ content }\n${ arrangement }`;
				} ),
			].join( '\n\n' );
		} );
		const rules = isOpen
			? [ COMPOSITION_RULES, entry?.compositions ].filter( Boolean ).join( ' ' )
			: `${ entry.name } shapes every section itself: give each one a different place in it, as its notes describe.`;
		return textResult( [ ...plans, rules ].join( '\n\n' ) );
	},
	{ annotations: READ_ONLY }
);
