import { isBlockMarkupFile, reviewBlockMarkup } from './block-markup';
import { toText } from './bytes';
import { spellingsOf } from './path-spellings';
import { isTemplatePartFile, linkSectionsToHome } from './section-links';
import { openSiteOf, type SiteAccessContext } from './site-access';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';

// Files that can hold block markup. An edit to any other, such as a stylesheet, isn't read again:
// on a live site each read is a trip to its server.
const MARKUP_EXTENSION = /\.(?:html?|php|txt|md)$/i;

interface FileWritingTool {
	execute(
		toolCallId: string,
		params: never,
		signal?: AbortSignal,
		onUpdate?: never
	): Promise< AgentToolResult< unknown > >;
}

/**
 * Wraps Write or Edit so the block markup a call writes is checked in the site's own editor, and
 * the result says what was fixed or is still wrong. `resolve` gives a path as the tool writes it.
 */
export function withBlockMarkupReview< TTool extends FileWritingTool >(
	tool: TTool,
	context: SiteAccessContext,
	resolve: ( file: string ) => string
): TTool {
	return {
		...tool,
		// Two calls on one file would race with the fix written after the first.
		executionMode: 'sequential',
		execute: async ( id: string, params: never, signal?: AbortSignal, onUpdate?: never ) => {
			const run = () => tool.execute( id, params, signal, onUpdate );
			const { path, content: written } = params as { path?: unknown; content?: unknown };
			if ( typeof path !== 'string' ) {
				return run();
			}
			let file = resolve( path );
			// Write says what the file will hold, so only block markup is worth reading the file for.
			if (
				typeof written === 'string'
					? ! isBlockMarkupFile( file, written )
					: ! MARKUP_EXTENSION.test( file )
			) {
				return run();
			}
			const site = await openSiteOf( context, [ file ] ).catch( () => undefined );
			let before = site && ( await readBefore( site.files, file ) );
			if ( site && written === undefined && before?.content === '' ) {
				// Edit also finds a file under another spelling of its path, so review the one it changes.
				for ( const spelling of spellingsOf( path ).slice( 1 ) ) {
					const found = await readBefore( site.files, resolve( spelling ) );
					if ( found.content !== '' ) {
						file = resolve( spelling );
						before = found;
						break;
					}
				}
			}
			const result = await run();
			if ( result.isError ) {
				return result;
			}
			const withNotes = ( notes: string[] ) => ( {
				...result,
				content: [
					...result.content,
					...notes.map( ( text ) => ( { type: 'text' as const, text } ) ),
				],
			} );
			if ( ! site || ! before ) {
				return typeof written === 'string'
					? withNotes( [
							'Block markup was not checked: the file is not inside a WordPress Studio site.',
					  ] )
					: result;
			}
			try {
				const content =
					typeof written === 'string' ? written : toText( await site.files.read( file ) );
				if ( content === before.content || ! isBlockMarkupFile( file, content ) ) {
					return result;
				}
				if ( before.content === undefined ) {
					throw before.error;
				}
				const label = file.split( /[/\\]/ ).slice( -2 ).join( '/' );
				const linked = isTemplatePartFile( file )
					? linkSectionsToHome( content )
					: { content, notes: [] };
				if ( linked.content !== content ) {
					await site.files.write( file, linked.content );
				}
				const review = await reviewBlockMarkup( site, label, linked.content, before.content );
				if ( review.content !== linked.content ) {
					await site.files.write( file, review.content );
				}
				return withNotes( [ ...linked.notes, ...review.notes ] );
			} catch ( error ) {
				return withNotes( [
					`Block validation could not complete: ${
						error instanceof Error ? error.message : String( error )
					}`,
				] );
			}
		},
	};
}

// What the file held before the call: nothing when it's new. A file that is there but can't be read
// is an error, since the blocks the call didn't touch couldn't be told apart.
async function readBefore(
	files: { read( file: string ): Promise< Uint8Array >; type( file: string ): Promise< unknown > },
	file: string
): Promise< { content: string; error?: undefined } | { content?: undefined; error: unknown } > {
	try {
		return { content: toText( await files.read( file ) ) };
	} catch ( error ) {
		const missing = await files.type( file ).then(
			( type ) => ! type,
			() => false
		);
		return missing ? { content: '' } : { error };
	}
}
