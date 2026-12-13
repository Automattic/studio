import { readFile } from 'node:fs/promises';
import { isBlockMarkupFile, reviewBlockMarkup } from '../block-markup';
import { openSiteOf, type SiteAccessContext } from '../site-access';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { TSchema } from 'typebox';

export function withBlockMarkupReview< S extends TSchema >(
	tool: AgentTool< S >,
	context: SiteAccessContext,
	resolve: ( file: string ) => string
): AgentTool< S > {
	return {
		...tool,
		executionMode: 'sequential',
		execute: async ( id, params, signal, onUpdate ) => {
			const { path } = params as { path?: unknown };
			if ( typeof path !== 'string' ) {
				return tool.execute( id, params, signal, onUpdate );
			}
			const file = resolve( path );
			const site = await openSiteOf( context, [ file ] ).catch( () => undefined );
			const read = () => ( site ? site.files.read( file ) : readFile( file ) );
			const before = await read().then(
				( data ) => ( { content: data.toString( 'utf8' ) } ),
				async ( error: unknown ) => {
					const missing =
						context.liveSite && site
							? await site.files.type( file ).then(
									( type ) => ! type,
									() => false
							  )
							: ( error as NodeJS.ErrnoException ).code === 'ENOENT';
					return missing ? { content: '' } : { error };
				}
			);
			const result = await tool.execute( id, params, signal, onUpdate );
			if ( result.isError ) {
				return result;
			}
			try {
				const content = ( await read() ).toString( 'utf8' );
				if ( ! isBlockMarkupFile( file, content ) || content === before.content ) {
					return result;
				}
				if ( ! site ) {
					throw new Error( 'The file is not inside a WordPress Studio site.' );
				}
				if ( 'error' in before ) {
					throw before.error;
				}
				const label = file.split( /[/\\]/ ).slice( -2 ).join( '/' );
				const review = await reviewBlockMarkup( site, label, content, before.content );
				if ( review.content !== content ) {
					await site.files.write( file, review.content );
				}
				return {
					...result,
					content: [
						...result.content,
						...review.notes.map( ( text ) => ( { type: 'text' as const, text } ) ),
					],
				};
			} catch ( error ) {
				return {
					...result,
					content: [
						...result.content,
						{
							type: 'text',
							text: `Block validation could not complete: ${
								error instanceof Error ? error.message : String( error )
							}`,
						},
					],
				};
			}
		},
	};
}
