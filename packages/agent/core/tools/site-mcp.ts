import {
	REMOTE_CHANGE,
	REMOTE_OVERWRITE,
	REMOTE_READ,
	type StudioToolDefinition,
	type ToolResult,
} from './define-tool';
import type { SiteMcpAccess, SiteMcpTool } from '@studio/agent/core/host';
import type { TObject } from 'typebox';

const PREFIX = 'site_';
const RESULT_LIMIT = 60_000;

// The model's name for one of the site's tools: `site_` and the server's name, in the characters
// model APIs take.
function siteMcpToolName( name: string ): string {
	return `${ PREFIX }${ name.replace( /[^a-zA-Z0-9_]/g, '_' ) }`.slice( 0, 64 );
}

function annotationsOf( tool: SiteMcpTool ) {
	if ( tool.annotations?.readOnlyHint ) {
		return REMOTE_READ;
	}
	return tool.annotations?.destructiveHint === false ? REMOTE_CHANGE : REMOTE_OVERWRITE;
}

function resultOf( answer: Awaited< ReturnType< SiteMcpAccess[ 'callTool' ] > > ): ToolResult {
	const content = answer.content.flatMap( ( part ): ToolResult[ 'content' ] => {
		if ( part.type === 'text' && typeof part.text === 'string' ) {
			const text =
				part.text.length > RESULT_LIMIT
					? `${ part.text.slice(
							0,
							RESULT_LIMIT
					  ) }\n… cut at ${ RESULT_LIMIT } characters: ask for less.`
					: part.text;
			return [ { type: 'text', text } ];
		}
		if ( part.type === 'image' && part.data && part.mimeType ) {
			return [ { type: 'image', data: part.data, mimeType: part.mimeType } ];
		}
		return [];
	} );
	if ( answer.isError ) {
		throw new Error(
			content.map( ( part ) => ( part.type === 'text' ? part.text : '' ) ).join( '\n' ) ||
				'The site’s MCP server reported an error.'
		);
	}
	return {
		content: content.length
			? content
			: [ { type: 'text', text: JSON.stringify( answer.structuredContent ?? null ) } ],
	};
}

/**
 * The site's own MCP tools as the agent's: each calls the server with the arguments the model
 * gave. They replace wp_cli and the file tools in a chat on a site reached through MCP alone.
 */
export function createSiteMcpTools(
	site: SiteMcpAccess,
	tools: SiteMcpTool[]
): StudioToolDefinition[] {
	return tools.map(
		( tool ): StudioToolDefinition => ( {
			name: siteMcpToolName( tool.name ),
			label: tool.title ?? tool.name,
			description: `${ tool.description ?? tool.title ?? tool.name } (The site's own MCP tool ${
				tool.name
			}.)`,
			parameters: ( tool.inputSchema ?? {
				type: 'object',
				properties: {},
			} ) as unknown as TObject,
			promptSnippet: `On the site, through its MCP server: ${ (
				tool.title ??
				tool.description ??
				tool.name
			)
				.split( '\n' )[ 0 ]
				.slice( 0, 120 ) }`,
			annotations: annotationsOf( tool ),
			handler: async ( args ) =>
				resultOf( await site.callTool( tool.name, ( args ?? {} ) as Record< string, unknown > ) ),
		} )
	);
}
