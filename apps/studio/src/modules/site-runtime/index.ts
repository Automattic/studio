import {
	createHydratedAiSession,
	loadHydratedAiSession,
	updateHydratedAiSessionMetadata,
} from '@studio/agent/node/sessions/manage';
import { updateSiteConversationMember } from '@studio/agent/node/sessions/site-conversations';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { isSiteConversationsEnabled } from '@studio/common/lib/site-conversations';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { parseRemoteSite } from '@studio/providers';
import {
	getWpcomUsername,
	registerSiteRuntimeAgent,
	type RuntimeTurn,
} from '@studio/providers/wpcom/browser';
import { __ } from '@wordpress/i18n';
import { runAgentTurn } from 'src/modules/ai-agent/run-manager';
import { runSiteRuntime, type SiteRuntimeAuth } from './lib/runtime-loop';

/**
 * The Studio agent as a member of WordPress.com site conversations: for each site the user added it
 * to, Main registers it there as a runtime-backed agent and, while Studio runs, claims the turns
 * that mention it, answers them with a Studio Code session per site conversation and writes the
 * reply to the site. See `lib/runtime-loop.ts`.
 */

const STUDIO_AGENT_LABEL = 'Studio';
const loops = new Map< string, { runtimeId: string; controller: AbortController } >();

async function readSiteAgents() {
	return ( await readConfig() ).desktop.siteRuntimeAgents ?? {};
}

function wpcomBlogId( siteId: string ): number {
	const { provider, identifier } = parseRemoteSite( siteId );
	if ( provider !== 'wpcom' || ! identifier || ! /^\d+$/.test( identifier ) ) {
		throw new Error( __( 'The Studio agent can join conversations on WordPress.com sites only.' ) );
	}
	return Number( identifier );
}

async function requireAuth( siteId: string ) {
	if ( ! isSiteConversationsEnabled() ) throw new Error( 'Site conversations are not enabled.' );
	const blogId = wpcomBlogId( siteId );
	const token = await readAuthToken();
	if ( ! token ) throw new Error( __( 'Log in to WordPress.com first.' ) );
	return { token, auth: { token: token.accessToken, blogId } };
}

function agentSlugFor( username: string ) {
	return `studio-${ username.toLowerCase().replace( /[^a-z0-9-]+/g, '-' ) }`;
}

// The Studio agent's slug on this site, when the signed-in user added it there.
export async function getStudioSiteAgent( siteId: string ): Promise< string | null > {
	const [ token, agents ] = await Promise.all( [ readAuthToken(), readSiteAgents() ] );
	const agent = agents[ siteId ];
	return agent && token && agent.userId === token.id ? agent.agentSlug : null;
}

// Registers the Studio agent on the site, adds it to the conversation and starts answering it.
export async function addStudioToSiteConversation(
	siteId: string,
	contextId: string
): Promise< { member: string } > {
	const { token, auth } = await requireAuth( siteId );
	const username = await getWpcomUsername( auth.token );
	const { agentSlug, runtimeId } = await registerSiteRuntimeAgent( auth, {
		agentSlug: agentSlugFor( username ),
		label: STUDIO_AGENT_LABEL,
	} );
	await updateConfig( ( { desktop } ) => {
		const agents = ( desktop.siteRuntimeAgents ??= {} );
		const existing = agents[ siteId ];
		agents[ siteId ] = {
			userId: token.id,
			agentSlug,
			runtimeId,
			sessions: existing?.runtimeId === runtimeId ? existing.sessions : {},
		};
	} );
	const member = `agent:${ agentSlug }`;
	await updateSiteConversationMember( siteId, contextId, member, 'mentioned' );
	await refreshSiteRuntimes();
	return { member };
}

// Stops the Studio agent answering on the site, and removes it from the site's routing.
export async function removeStudioFromSite( siteId: string ): Promise< void > {
	const agent = ( await readSiteAgents() )[ siteId ];
	if ( ! agent ) return;
	await updateConfig( ( { desktop } ) => {
		delete desktop.siteRuntimeAgents?.[ siteId ];
	} );
	await refreshSiteRuntimes();
	const { auth } = await requireAuth( siteId );
	await registerSiteRuntimeAgent( auth, {
		agentSlug: agent.agentSlug,
		label: STUDIO_AGENT_LABEL,
		runtimeId: agent.runtimeId,
		operation: 'remove',
	} );
}

async function siteAuth( siteId: string, runtimeId: string ): Promise< SiteRuntimeAuth | null > {
	if ( ! isSiteConversationsEnabled() ) return null;
	const [ token, agents ] = await Promise.all( [ readAuthToken(), readSiteAgents() ] );
	const agent = agents[ siteId ];
	if ( ! token || ! agent || agent.userId !== token.id || agent.runtimeId !== runtimeId ) {
		return null;
	}
	return { token: token.accessToken, blogId: wpcomBlogId( siteId ) };
}

// The Studio Code session that continues this site conversation, created on its first turn.
async function sessionFor( siteId: string, conversationId: string ): Promise< string > {
	const sessionsRoot = getSessionsDirectory();
	const existing = ( await readSiteAgents() )[ siteId ]?.sessions[ conversationId ];
	if ( existing ) {
		const found = await loadHydratedAiSession( sessionsRoot, existing ).catch( () => null );
		if ( found ) return found.summary.id;
	}
	const { id } = await createHydratedAiSession( sessionsRoot );
	await updateHydratedAiSessionMetadata( sessionsRoot, id, {
		title: __( 'Site conversation' ),
	} ).catch( () => undefined );
	await updateConfig( ( { desktop } ) => {
		const agent = desktop.siteRuntimeAgents?.[ siteId ];
		if ( agent ) agent.sessions[ conversationId ] = id;
	} );
	return id;
}

function runtimeTurnPrompt( turn: RuntimeTurn ): string {
	if ( ! turn.history.length ) return turn.message;
	const transcript = turn.history
		.map( ( { role, content, agentSlug } ) => `${ agentSlug ?? role }: ${ content }` )
		.join( '\n\n' );
	return [
		'You were mentioned in a conversation on a WordPress site. Your reply is posted to it.',
		`<conversation_history>\n${ transcript }\n</conversation_history>`,
		turn.message,
	].join( '\n\n' );
}

function startLoop( siteId: string, runtimeId: string ) {
	const controller = new AbortController();
	loops.set( siteId, { runtimeId, controller } );
	void runSiteRuntime( {
		runtimeId,
		signal: controller.signal,
		getAuth: () => siteAuth( siteId, runtimeId ),
		runTurn: async ( turn, signal ) =>
			runAgentTurn( {
				sessionId: await sessionFor( siteId, turn.conversationId ),
				prompt: runtimeTurnPrompt( turn ),
				signal,
			} ),
		onError: ( error ) => console.warn( `Studio agent runtime on ${ siteId }:`, error ),
	} ).finally( () => {
		if ( loops.get( siteId )?.controller === controller ) loops.delete( siteId );
	} );
}

// Starts a loop for each site the signed-in user added the Studio agent to, and stops the rest.
// Called at launch, on sign-in and sign-out, and when the user adds or removes the agent.
export async function refreshSiteRuntimes(): Promise< void > {
	const token = isSiteConversationsEnabled() ? await readAuthToken().catch( () => null ) : null;
	const agents = token ? await readSiteAgents() : {};
	const wanted = new Map(
		Object.entries( agents )
			.filter( ( [ , agent ] ) => agent.userId === token?.id )
			.map( ( [ siteId, agent ] ) => [ siteId, agent.runtimeId ] )
	);
	for ( const [ siteId, loop ] of loops ) {
		if ( wanted.get( siteId ) !== loop.runtimeId ) {
			loop.controller.abort();
			loops.delete( siteId );
		}
	}
	for ( const [ siteId, runtimeId ] of wanted ) {
		if ( ! loops.has( siteId ) ) startLoop( siteId, runtimeId );
	}
}

export function stopSiteRuntimes(): void {
	for ( const { controller } of loops.values() ) controller.abort();
	loops.clear();
}
