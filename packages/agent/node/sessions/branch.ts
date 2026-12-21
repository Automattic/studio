import fs from 'node:fs/promises';
import path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import {
	readSessionMetadata,
	deleteSessionMetadata,
	updateSessionMetadata,
} from '@studio/common/lib/session-metadata';
import { resolveResumeSessionContext } from './context';
import { loadAiSession } from './store';
import { hydrateAiSessionSummaryWithPlacement } from './placement';
import { getChatMembers } from '@studio/agent/protocol/sessions/chat-members';
import { resolveActiveSiteFromEntries } from '@studio/agent/protocol/sessions/active-site';
import { getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { resolveSessionThinking } from '@studio/agent/protocol/sessions/model';

export async function branchSession( root: string, sessionId: string, entryId: string ) {
	const source = await loadAiSession( root, sessionId );
	const boundary = getCompletedTurnBoundary( source.entries, entryId );
	if ( ! boundary ) throw new Error( 'Choose a completed turn to branch from.' );
	const manager = SessionManager.open(
		source.summary.filePath,
		path.dirname( source.summary.filePath )
	);
	const file = manager.createBranchedSession( boundary );
	if ( ! file ) throw new Error( 'Could not create the branch.' );
	const sourceStem = source.summary.filePath.slice( 0, -6 );
	const branchStem = file.slice( 0, -6 );
	const assets: Array< { source: string; target: string } > = [];
	try {
		for ( const entry of await fs.readdir( path.dirname( sourceStem ) ) ) {
			if (
				entry.startsWith( path.basename( sourceStem ) + '.' ) &&
				entry !== path.basename( source.summary.filePath )
			) {
				const asset = {
					source: path.join( path.dirname( sourceStem ), entry ),
					target: branchStem + entry.slice( path.basename( sourceStem ).length ),
				};
				assets.push( asset );
				await fs.cp( asset.source, asset.target, { recursive: true, dereference: true } );
			}
		}
		const copied = await fs.readFile( file, 'utf8' ).catch( ( error: NodeJS.ErrnoException ) => {
			if ( error.code !== 'ENOENT' ) throw error;
			return (
				[ manager.getHeader(), ...manager.getEntries() ]
					.map( ( entry ) => JSON.stringify( entry ) )
					.join( '\n' ) + '\n'
			);
		} );
		const relocate = ( value: unknown ): unknown => {
			if ( typeof value === 'string' )
				return assets.reduce(
					( text, asset ) => text.split( asset.source ).join( asset.target ),
					value
				);
			if ( Array.isArray( value ) ) return value.map( relocate );
			if ( value && typeof value === 'object' )
				return Object.fromEntries(
					Object.entries( value ).map( ( [ key, item ] ) => [ key, relocate( item ) ] )
				);
			return value;
		};
		await fs.writeFile(
			file,
			copied
				.trim()
				.split( '\n' )
				.map( ( line ) => JSON.stringify( relocate( JSON.parse( line ) ) ) )
				.join( '\n' ) + '\n'
		);
		const branch = SessionManager.open( file );
		const context = resolveResumeSessionContext( source );
		const latestSite = [ ...source.entries ]
			.reverse()
			.find( ( entry ) => isStudioCustomEntryOfType( entry, 'studio.site_selected' ) );
		if ( context.model )
			branch.appendCustomEntry( 'studio.session_context', {
				provider: context.provider,
				model: context.model,
				thinking: resolveSessionThinking( source.entries, context.model ),
			} );
		if ( latestSite?.type === 'custom' )
			branch.appendCustomEntry( latestSite.customType, latestSite.data );
		branch.appendCustomEntry( 'studio.chat_members', {
			members: getChatMembers(
				source.entries,
				resolveActiveSiteFromEntries( source.entries )?.remoteSite
			),
		} );
		branch.appendCustomEntry( 'studio.branch_origin', { sessionId: source.summary.id, entryId } );
		await fs.writeFile(
			file,
			[ branch.getHeader(), ...branch.getEntries() ]
				.map( ( entry ) => JSON.stringify( entry ) )
				.join( '\n' ) + '\n'
		);
		const placement = ( await readSessionMetadata( source.summary.id ) )?.placement;
		if ( placement ) await updateSessionMetadata( branch.getSessionId(), { placement } );
		return hydrateAiSessionSummaryWithPlacement(
			( await loadAiSession( root, branch.getSessionId() ) ).summary,
			placement
		);
	} catch ( error ) {
		await deleteSessionMetadata( manager.getSessionId() );
		await fs.rm( file, { force: true } );
		await Promise.all(
			assets.map( ( asset ) => fs.rm( asset.target, { recursive: true, force: true } ) )
		);
		throw error;
	}
}
