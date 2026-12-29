import { dataResult, textResult } from '@studio/agent/core/tools/utils';
import { defineTool, LOCAL_OVERWRITE, READ_ONLY } from '@studio/agent/core/tools/define-tool';
import { Type } from 'typebox';
import type { Knowledge } from '@studio/agent/core/system-prompt';

// As much of a document as one call returns.
const PAGE = 30_000;

/** Reads and changes the documents the organization's bots share. */
export const createKnowledgeTools = ( { read, save }: Knowledge ) => [
	defineTool(
		'read_knowledge',
		'Reads what the user’s bots all know: documents about their business, clients, style and decisions. Without `document`, finds documents, or lists them all when nothing matches.',
		{
			query: Type.Optional(
				Type.String( {
					description: 'One or two keywords. Only documents with all of them match.',
				} )
			),
			document: Type.Optional( Type.Integer( { description: 'The id of a document to read.' } ) ),
			from: Type.Optional(
				Type.Integer( { minimum: 0, description: 'Where to continue in a long document.' } )
			),
		},
		async ( { query, document, from = 0 } ) => {
			if ( ! document ) {
				return dataResult( await read( { query } ) );
			}
			const { content = '', ...found } = await read( { document } );
			const end = from + PAGE;
			return dataResult( {
				...found,
				content: content.slice( from, end ),
				...( content.length > end ? { continueFrom: end } : {} ),
			} );
		},
		{ annotations: READ_ONLY, promptSnippet: 'Look up what the user’s bots all know' }
	),
	defineTool(
		'save_knowledge',
		'Adds or changes a document all the user’s bots read. Use it when the user wants every bot to know something, and look for a document about it first. What only you need goes in your own memory instead, never in both.',
		{
			document: Type.Optional(
				Type.Integer( { description: 'The id of the document to change. Leave out to add one.' } )
			),
			title: Type.Optional( Type.String( { description: 'Needed for a new document.' } ) ),
			find: Type.Optional(
				Type.String( {
					minLength: 1,
					description:
						'Text that’s in the document exactly once, which `content` replaces. Without it, `content` replaces the whole document, so read it first and include what should stay.',
				} )
			),
			content: Type.String( { description: 'What to write, in Markdown.' } ),
		},
		async ( change ) => {
			const { id, title } = await save( change );
			return textResult(
				`Saved “${ title }” (document ${ id }). All the user’s bots can read it.`
			);
		},
		{ annotations: LOCAL_OVERWRITE, promptSnippet: 'Add to what the user’s bots all know' }
	),
];
