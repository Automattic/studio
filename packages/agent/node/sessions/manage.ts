import { createHash } from 'node:crypto';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getFinishedThreadMessage } from '@studio/agent/protocol/sessions/thread';
import { parseRemoteSite } from '@studio/providers';
import {
	getOrganizationChannels,
	readOrganizationChannels,
	withOrganizationLock,
} from '@studio/common/sites/organization-channels';
import { __ } from '@wordpress/i18n';
import { arePathsEqual } from '@studio/common/lib/fs-utils';
import {
	deleteSessionMetadata,
	readSessionMetadata,
	readSessionsMetadata,
	updateSessionMetadata,
	type SessionMetadata,
} from '@studio/common/lib/session-metadata';
import {
	getSessionSiteAgent,
	resolveActiveSiteFromEntries,
} from '@studio/agent/protocol/sessions/active-site';
import {
	hydrateAiSessionSummaryWithPlacement,
	setAiSessionSitePlacement,
} from '@studio/agent/node/sessions/placement';
import {
	appendStudioEntry,
	createAiSession,
	deleteAiSession,
	listAiSessions,
	loadAiSession,
} from '@studio/agent/node/sessions/store';
import type {
	AiSessionMetadata,
	AiSessionSummary,
	LoadedAiSession,
	RemoteSessionSite,
	SiteAgentSelection,
} from '@studio/agent/protocol/sessions/types';
import type { SessionPlacement } from '@studio/common/lib/config/schema';

export { searchSessionMessages } from './message-search';
export { readChatQueues, writeChatQueue } from './queue';

/**
 * Session listing + creation, hydrated with the metadata that lives outside the
 * session JSONL in the config file: the archived, title and unread fields, and
 * the site placement.
 */

// A local site a session can be bound to.
export interface SessionSite {
	id: string;
	name: string;
	path: string;
}

function hydrateAiSessionSummary(
	summary: AiSessionSummary,
	metadata?: SessionMetadata,
	channelTitle?: string
): AiSessionSummary {
	return hydrateAiSessionSummaryWithPlacement(
		{
			...summary,
			archived: metadata?.archived,
			skipConfirmations: metadata?.skipConfirmations,
			title: channelTitle ?? metadata?.title,
			unread: metadata?.unread,
		},
		metadata?.placement
	);
}

// Keep only recognized fields so a host can pass a request body straight through.
export async function updateHydratedAiSessionMetadata(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	{ archived, skipConfirmations, title, unread }: AiSessionMetadata
): Promise< AiSessionSummary > {
	const { summary } = await loadAiSession( rootDirectory, sessionIdOrPrefix );
	if ( summary.isChannelMain && ( archived !== undefined || title !== undefined ) ) {
		throw new Error( __( 'Change the channel instead of its main chat.' ) );
	}
	const patch = Object.fromEntries(
		Object.entries( {
			archived,
			skipConfirmations: typeof skipConfirmations === 'boolean' ? skipConfirmations : undefined,
			title,
			unread,
		} ).filter( ( [ , value ] ) => value !== undefined )
	);
	return hydrateAiSessionSummary(
		summary,
		await updateSessionMetadata( summary.id, patch ),
		await readMainChannelTitle( summary )
	);
}

export async function listHydratedAiSessions(
	rootDirectory: string
): Promise< AiSessionSummary[] > {
	const [ sessions, metadata ] = await Promise.all( [
		listAiSessions( rootDirectory ),
		readSessionsMetadata(),
	] );
	const channels = sessions.some( ( session ) => session.isChannelMain && session.channelId )
		? await readOrganizationChannels()
		: [];
	const titles = new Map( channels.map( ( { id, name } ) => [ id, name ] ) );
	return sessions.map( ( session ) =>
		hydrateAiSessionSummary(
			session,
			metadata[ session.id ],
			session.isChannelMain ? titles.get( session.channelId! ) : undefined
		)
	);
}

async function readMainChannelTitle( summary: AiSessionSummary ) {
	if ( ! summary.isChannelMain || ! summary.channelId ) return;
	return ( await readOrganizationChannels() ).find(
		( channel ) => channel.id === summary.channelId
	)?.name;
}

export async function loadHydratedAiSession(
	rootDirectory: string,
	sessionIdOrPrefix: string
): Promise< LoadedAiSession > {
	const session = await loadAiSession( rootDirectory, sessionIdOrPrefix );
	const metadata = await readSessionMetadata( session.summary.id );
	return {
		...session,
		summary: hydrateAiSessionSummary(
			session.summary,
			metadata,
			await readMainChannelTitle( session.summary )
		),
	};
}

// Deletes one chat someone picked: its transcript and the metadata kept about it. A main chat
// goes only with its site.
export async function deleteHydratedAiSession(
	rootDirectory: string,
	sessionIdOrPrefix: string
): Promise< AiSessionSummary > {
	const { summary } = await loadAiSession( rootDirectory, sessionIdOrPrefix );
	if ( summary.isChannelMain ) {
		throw new Error( __( 'Change the channel instead of its main chat.' ) );
	}
	const deleted = await deleteAiSession( rootDirectory, summary.id );
	await deleteSessionMetadata( deleted.id );
	return deleted;
}

// The session a turn in this process is writing to. Deleting its site leaves it until
// the hold is released, so the turn that asked for the deletion can finish.
let held: { sessionId: string; deleteFrom?: string } | undefined;

export function holdAiSession( sessionId: string ): () => Promise< void > {
	const hold: NonNullable< typeof held > = { sessionId };
	held = hold;
	return async () => {
		if ( held === hold ) {
			held = undefined;
		}
		if ( hold.deleteFrom ) {
			await deleteAiSession( hold.deleteFrom, sessionId );
			await deleteSessionMetadata( sessionId );
		}
	};
}

// Match by id OR path: placements may hold either a stale path (site moved) or
// a stale id, and sidebar grouping is transitioning from path- to id-keyed —
// matching both ensures no session is left orphaned by a site deletion.
export async function deleteAiSessionsForSite(
	rootDirectory: string,
	site: Pick< SessionSite, 'id' | 'path' >
): Promise< string[] > {
	const sessionIds = Object.entries( await readSessionsMetadata() )
		.filter(
			( [ , { placement } ] ) =>
				placement?.kind === 'site' &&
				( placement.siteId === site.id || arePathsEqual( placement.sitePath, site.path ) )
		)
		.map( ( [ sessionId ] ) => sessionId );
	const heldIndex = held ? sessionIds.indexOf( held.sessionId ) : -1;
	if ( held && heldIndex !== -1 ) {
		sessionIds.splice( heldIndex, 1 );
		held.deleteFrom = rootDirectory;
	}

	for ( const sessionId of sessionIds ) {
		try {
			await deleteAiSession( rootDirectory, sessionId );
		} catch {
			// A placement can outlive its session file; still drop the metadata.
		}
	}
	await deleteSessionMetadata( ...sessionIds );
	return sessionIds;
}

/**
 * Create a session. When a `site` is given, the session is bound to it
 * (recorded in the session file) and its placement is persisted so the UI shows
 * it under that site. A remote site is a WordPress.com site the chat works on directly.
 */
export async function createHydratedAiSession(
	rootDirectory: string,
	options: {
		site?: SessionSite;
		remoteSite?: RemoteSessionSite;
		channelId?: string;
		isChannelMain?: boolean;
	} = {}
): Promise< AiSessionSummary > {
	const { site, remoteSite, channelId, isChannelMain } = options;
	if ( channelId !== undefined ) {
		return withOrganizationLock( 'chat.lock', async () => {
			const channel = ( await getOrganizationChannels() ).find( ( row ) => row.id === channelId );
			if ( site || remoteSite || ! channel ) {
				throw new Error( __( 'That channel is no longer available.' ) );
			}
			const main =
				isChannelMain &&
				( await listAiSessions( rootDirectory ) ).find(
					( session ) => session.channelId === channelId && session.isChannelMain
				);
			const summary =
				main || ( await createAiSession( rootDirectory, { channelId, isChannelMain } ) );
			const metadata = main ? await readSessionMetadata( main.id ) : undefined;
			return hydrateAiSessionSummary( summary, metadata, isChannelMain ? channel.name : undefined );
		} );
	}
	if ( isChannelMain ) {
		return withOrganizationLock( 'chat.lock', async () => {
			const owner = remoteSite?.id ?? site?.id;
			const main = ( await listHydratedAiSessions( rootDirectory ) ).find(
				( session ) => session.isChannelMain && ! session.channelId && session.ownerSiteId === owner
			);
			return main ?? createStudioChat( rootDirectory, site, remoteSite, true );
		} );
	}
	return createStudioChat( rootDirectory, site, remoteSite );
}

async function createStudioChat(
	rootDirectory: string,
	site?: SessionSite,
	remoteSite?: RemoteSessionSite,
	isChannelMain?: boolean
) {
	if ( remoteSite ) {
		return createRemoteAiSession( rootDirectory, remoteSite, isChannelMain );
	}
	if ( ! site ) {
		return hydrateAiSessionSummary( await createAiSession( rootDirectory, { isChannelMain } ) );
	}

	const created = await createAiSession( rootDirectory, {
		isChannelMain,
		site: { id: site.id, name: site.name, path: site.path },
	} );
	const placement = await setAiSessionSitePlacement( created.id, {
		siteId: site.id,
		siteName: site.name,
		sitePath: site.path,
	} );
	return hydrateAiSessionSummary( created, { placement } );
}

async function createRemoteAiSession(
	rootDirectory: string,
	{ id, name, url, siteAgent }: RemoteSessionSite,
	isChannelMain?: boolean
): Promise< AiSessionSummary > {
	if (
		! parseRemoteSite( String( id ) ).identifier ||
		typeof name !== 'string' ||
		typeof url !== 'string'
	) {
		throw new Error( `Unsupported remote site: ${ id }` );
	}
	const created = await createAiSession( rootDirectory, {
		isChannelMain,
		site: { id, name, path: '', remoteSite: id, url },
	} );
	if ( siteAgent ) {
		await appendStudioEntry( rootDirectory, created.id, 'studio.site_agent', {
			siteId: id,
			agentId: siteAgent.agentId,
			model: siteAgent.model,
		} );
	}
	const placement: SessionPlacement = { kind: 'remote', siteId: id, siteName: name, url };
	await updateSessionMetadata( created.id, { placement } );
	return hydrateAiSessionSummary( created, { placement } );
}

function getActiveSiteId( entries: LoadedAiSession[ 'entries' ] ): string | undefined {
	const site = resolveActiveSiteFromEntries( entries );
	return site?.remoteSite ?? site?.id;
}

export async function setSessionSiteAgent(
	rootDirectory: string,
	sessionId: string,
	selection: SiteAgentSelection
): Promise< void > {
	const { summary, entries } = await loadAiSession( rootDirectory, sessionId );
	const siteId = getActiveSiteId( entries );
	if ( ! siteId ) {
		throw new Error( `Session ${ summary.id } has no site` );
	}
	await appendStudioEntry( rootDirectory, summary.id, 'studio.site_agent', {
		...selection,
		siteId,
	} );
}

// Switch only the model of the currently selected site agent.
export async function setSessionSiteAgentModel(
	rootDirectory: string,
	sessionId: string,
	model: string
): Promise< void > {
	const { summary, entries } = await loadAiSession( rootDirectory, sessionId );
	const siteId = getActiveSiteId( entries );
	const siteAgent = siteId && getSessionSiteAgent( entries, siteId );
	if ( ! siteAgent ) {
		throw new Error( `Session ${ summary.id } has no site agent` );
	}
	await appendStudioEntry( rootDirectory, summary.id, 'studio.site_agent', {
		...siteAgent,
		model,
	} );
}

export async function sendThreadReply< T >(
	root: string,
	sourceId: string,
	entryId: string,
	send: ( sessionId: string ) => Promise< T >
): Promise< T > {
	if ( ! isMultiplayerEnabled() ) throw new Error( __( 'Multiplayer mode is off.' ) );
	const source = await loadHydratedAiSession( root, sourceId );
	const { channelId, ownerSiteId, ownerSitePath, ownerSiteName } = source.summary;
	if ( ! source.summary.isChannelMain || ( ! channelId && ( ! ownerSiteId || ! ownerSitePath ) ) ) {
		throw new Error( __( 'Threads must start in a local channel’s main chat.' ) );
	}
	if (
		channelId &&
		! ( await getOrganizationChannels() ).some( ( row ) => row.id === channelId )
	) {
		throw new Error( __( 'That channel is no longer available.' ) );
	}
	const message = getFinishedThreadMessage( source.entries, entryId );
	if ( ! message ) throw new Error( __( 'That message is not finished or no longer exists.' ) );
	const key = createHash( 'sha256' )
		.update( JSON.stringify( [ source.summary.id, message.entryId ] ) )
		.digest( 'hex' );
	return withOrganizationLock( `thread-${ key }.lock`, async () => {
		const origin = { ...message, sessionId: source.summary.id };
		const existing = ( await listHydratedAiSessions( root ) ).find(
			( row ) =>
				row.threadOrigin?.sessionId === origin.sessionId &&
				row.threadOrigin.entryId === origin.entryId
		);
		if ( existing ) {
			const result = await send( existing.id );
			if ( existing.archived ) await updateSessionMetadata( existing.id, { archived: false } );
			return result;
		}
		const site =
			! channelId && ownerSiteId && ownerSitePath
				? { id: ownerSiteId, path: ownerSitePath, name: ownerSiteName ?? ownerSiteId }
				: undefined;
		const created = await createAiSession( root, { channelId, site, threadOrigin: origin } );
		try {
			if ( site )
				await setAiSessionSitePlacement( created.id, {
					siteId: site.id,
					siteName: site.name,
					sitePath: site.path,
				} );
			return await send( created.id );
		} catch ( error ) {
			await deleteHydratedAiSession( root, created.id );
			throw error;
		}
	} );
}

export { branchSession } from './branch';
