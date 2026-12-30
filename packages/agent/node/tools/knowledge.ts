import { dataResult, textResult } from '@studio/agent/core/tools/utils';
import { defineTool, LOCAL_OVERWRITE, READ_ONLY } from '@studio/agent/core/tools/define-tool';
import { Type } from 'typebox';
import type { Knowledge } from '@studio/agent/core/system-prompt';

const CHUNK_SIZE = 30_000;

export const createKnowledgeTools = ( { read, save }: Knowledge ) => [
	defineTool(
		'read_knowledge',
		'Lists the Knowledge pages all the user’s bots share, in tree order. Search with keywords, or give a page id to read its text and see what’s inside it.',
		{
			query: Type.Optional( Type.String( { description: 'One or two keywords to search for.' } ) ),
			page: Type.Optional(
				Type.Integer( { minimum: 1, description: 'The id of the page to read.' } )
			),
			from: Type.Optional(
				Type.Integer( { minimum: 0, description: 'Where to continue on a long page.' } )
			),
		},
		async ( { query, page, from = 0 } ) => {
			if ( ! page ) {
				const { pages, more } = await read( { query } );
				return dataResult( {
					pages:
						pages?.map( ( { parent, inside, ...entry } ) => ( {
							...entry,
							inside: inside ?? parent,
						} ) ) ?? [],
					...( more ? { note: 'More pages exist. Search with keywords to find them.' } : {} ),
				} );
			}
			const { content = '', children, ...found } = await read( { page } );
			const end = from + CHUNK_SIZE;
			return dataResult( {
				...found,
				children: children?.map( ( { id, title } ) => ( { id, title } ) ),
				content: content.slice( from, end ),
				...( content.length > end ? { continueFrom: end } : {} ),
			} );
		},
		{ annotations: READ_ONLY, promptSnippet: 'Look up what the user’s bots all know' }
	),
	defineTool(
		'save_knowledge',
		'Adds or changes a Knowledge page. Look at the pages first, change the existing page if it covers the same thing, and put a new page inside the page it belongs to. Keep what only you need in your own memory instead.',
		{
			page: Type.Optional(
				Type.Integer( {
					minimum: 1,
					description: 'The id of the page to change. Leave out to add one.',
				} )
			),
			title: Type.Optional( Type.String( { description: 'The title. Required for a new page.' } ) ),
			inside: Type.Optional(
				Type.Integer( {
					minimum: 0,
					description:
						'The id of the page to put this page inside, or 0 for the top level. For an existing page, giving this moves it.',
				} )
			),
			find: Type.Optional(
				Type.String( {
					minLength: 1,
					description: 'Text that appears exactly once on the page, to replace with content.',
				} )
			),
			content: Type.Optional(
				Type.String( {
					description:
						'The Markdown to write. Required for a new page or with find. Without find, this replaces the whole text, so read it first and include what should stay. Leave out to keep the current text when moving a page.',
				} )
			),
		},
		async ( change ) => {
			const { id, title } = await save( change );
			return textResult( `Saved “${ title }” (page ${ id }). All the user’s bots can read it.` );
		},
		{ annotations: LOCAL_OVERWRITE, promptSnippet: 'Add to what the user’s bots all know' }
	),
];
