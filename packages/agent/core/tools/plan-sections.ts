import { Type } from 'typebox';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

const MIN_HOME_SECTIONS = 4;

export const planSectionsTool = defineTool(
	'plan_sections',
	`Checks the content plan of a site before it is built. Call it once, after the layout is settled, with every page in order, the home page first with at least ${ MIN_HOME_SECTIONS } sections below its hero. Leave out headers, heroes, and footers, which the layout shapes.`,
	{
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
					} )
				),
			} ),
			{ minItems: 1 }
		),
		short: Type.Optional(
			Type.Boolean( { description: 'True only when the user asked for a short home page.' } )
		),
	},
	async ( { pages, short } ) => {
		const [ { page, sections } ] = pages;
		if ( ! short && sections.length < MIN_HOME_SECTIONS ) {
			throw new Error(
				`${ page } has ${ sections.length } sections below its hero; plan at least ${ MIN_HOME_SECTIONS }, each with a job and content of its own. Use what the other pages hold, such as a few items from the menu with their details, and never invent facts about the business.`
			);
		}
		return textResult(
			'The plan holds. Build every section in it with the content listed, arranged as the layout asks.'
		);
	},
	{ annotations: READ_ONLY }
);
