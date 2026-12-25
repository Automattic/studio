import { sessionForDisplay } from '@studio/agent/protocol/sessions/display';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { deleteAccountData } from './account';
import { LiveAgentRuns } from './agent/runs';
import { readSavedImage } from './agent/platform';
import { applyBlueprint, type LiveBlueprint } from './blueprint';
import { LiveChats } from './chats';
import { expectedError } from './error-reporting';
import { previewSignInUrl } from '@studio/common/sites/live-preview';
import { closeSites, openNewSite, openSite, readAsset, type WpCliAsset } from './ssh';
import type { LiveSignIn } from './auth';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';
import type {
	AiSessionMetadata,
	LoadedAiSession,
	SiteAgentSelection,
} from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { AiModelId, ProviderId } from '@studio/providers';

// What the backend tells every page: an agent run's event, or a chat that changed on the service
// (the list, with no id), or that the user's data was deleted.
export type LiveBackendEvent =
	| { type: 'agent'; event: AgentRunEvent }
	| { type: 'chats'; sessionId?: string }
	| { type: 'data-deleted' };

const APPLY_ATTEMPTS = 3;
const APPLY_PAUSE_MS = 20_000;

export interface LiveBackendOptions {
	wpCli: WpCliAsset;
	// Studio's Blueprint runner.
	blueprints: WpCliAsset;
}

// A turn is open from its prompt until the entry that closes it.
function turnLeftOpen( entries: LoadedAiSession[ 'entries' ] ) {
	const last = ( type: 'studio.turn_closed' | 'studio.user_prompt' ) =>
		entries.map( ( entry ) => isStudioCustomEntryOfType( entry, type ) ).lastIndexOf( true );
	return last( 'studio.user_prompt' ) > last( 'studio.turn_closed' );
}

const REFRESH_MS = 10_000;
// While another browser runs one of the chats, to follow its turn.
const FOLLOW_MS = 2500;

/**
 * Studio Cloud's backend: the user's chats and the agent that runs them. One instance serves all
 * the app's tabs from a shared worker, so a chat has one runner in this browser and its turn
 * outlives the tab that started it.
 */
export function createLiveBackend(
	options: LiveBackendOptions,
	emit: ( event: LiveBackendEvent ) => void
) {
	const chats = new LiveChats( ( sessionId ) => emit( { type: 'chats', sessionId } ) );
	const runs = new LiveAgentRuns( chats, options.wpCli, ( event ) =>
		emit( { type: 'agent', event } )
	);
	let signedIn = false;
	let token: string | undefined;
	let timer: ReturnType< typeof setTimeout > | undefined;
	let refreshing: Promise< void > = Promise.resolve();

	// One at a time: the last to start is the last to write.
	const refresh = () => {
		const next = refreshing.then( readChats );
		refreshing = next.catch( () => undefined );
		return next;
	};
	const readChats = async () => {
		clearTimeout( timer );
		if ( ! signedIn ) {
			return;
		}
		await chats.refresh().catch( () => undefined );
		const following = ( await chats.list() ).length ? await chats.anyRunningElsewhere() : false;
		timer = setTimeout( () => void refresh(), following ? FOLLOW_MS : REFRESH_MS );
	};

	return {
		async setSignIn( signIn: LiveSignIn | null ) {
			runs.setSignIn( signIn );
			if ( signIn?.token !== token ) {
				closeSites();
			}
			signedIn = !! signIn;
			token = signIn?.token;
			await refresh();
		},
		// Opens a site's connection ahead of a turn, which then finds it open. Resolves with whether
		// the site can be reached that way.
		async connectSite( site: { id: number; url: string } ) {
			if ( ! token ) {
				return false;
			}
			const access = await openSite( token, site, options.wpCli );
			await access?.close();
			return !! access;
		},
		// Closes the connection kept for a site that was removed.
		async closeSite( siteId: number ) {
			closeSites( siteId );
		},
		// The address that signs the app's preview in to a site, or null when its plan has no SSH.
		async signInPreview( site: { id: number; url: string }, origin: string ) {
			if ( ! token ) {
				throw expectedError( 'Log in to WordPress.com first.' );
			}
			const access = await openSite( token, site, options.wpCli );
			if ( ! access ) {
				return null;
			}
			try {
				return await previewSignInUrl( access, origin );
			} finally {
				// The address doesn't wait for the edge cache's purge.
				void access.close().catch( () => undefined );
			}
		},
		// Applies a Blueprint to a site that was just made, which keeps `name`.
		async applyBlueprint(
			site: { id: number; url: string },
			name: string,
			blueprint: LiveBlueprint
		) {
			if ( ! token ) {
				throw expectedError( 'Log in to WordPress.com first.' );
			}
			const signedIn = token;
			const access = await openNewSite( () => openSite( signedIn, site, options.wpCli ) );
			if ( ! access ) {
				throw new Error( 'WordPress.com hasn’t opened this site’s server yet.' );
			}
			try {
				// WordPress.com is still setting a new site up for a minute or so, which fails a step
				// now and then: the Blueprint is applied again from its start.
				for ( let attempt = 1; ; attempt++ ) {
					try {
						await applyBlueprint( access, blueprint, name, () => readAsset( options.blueprints ) );
						break;
					} catch ( error ) {
						if ( attempt === APPLY_ATTEMPTS ) {
							throw error;
						}
						await new Promise( ( resolve ) => setTimeout( resolve, APPLY_PAUSE_MS ) );
					}
				}
			} finally {
				await access.close();
			}
		},
		// Deletes everything the service keeps for the user, and this browser's copy.
		async deleteAccountData() {
			// Which chats other browsers run, as of now.
			await refresh();
			if ( ( await runs.getActiveRuns() ).length || ( await chats.anyRunningElsewhere() ) ) {
				throw expectedError( 'Stop the chats that are running, then try again.' );
			}
			await chats.settledAll();
			try {
				await deleteAccountData();
			} finally {
				// Also drops what a read under way during the deletion wrote back.
				await refresh();
			}
			emit( { type: 'data-deleted' } );
		},
		getSessions: () => chats.list(),
		async getSession( sessionId: string ) {
			const loaded = await chats.load( sessionId );
			const running = ( await runs.getActiveRuns() ).some( ( run ) => run.sessionId === sessionId );
			if (
				running ||
				! turnLeftOpen( loaded.entries ) ||
				( await chats.runningElsewhere( sessionId ) )
			) {
				return sessionForDisplay( loaded );
			}
			// Its runner is gone, with the browser that had it: the turn shows as stopped.
			await chats.appendCustom( sessionId, 'studio.turn_closed', { status: 'interrupted' } );
			return sessionForDisplay( await chats.load( sessionId ) );
		},
		createSession: ( site?: Parameters< LiveAgentRuns[ 'createSession' ] >[ 0 ] ) =>
			runs.createSession( site ),
		updateSessionMetadata: ( sessionId: string, patch: AiSessionMetadata ) =>
			chats.updateMetadata( sessionId, patch ),
		undoGalleryEdit: ( sessionId: string, id: string ) => runs.undoGalleryEdit( sessionId, id ),
		continueSession: (
			sessionId: string,
			prompt: string,
			input?: Omit< StudioAiSessionInputPayload, 'prompt' >
		) => runs.continueSession( sessionId, prompt, input ),
		getActiveRuns: () => runs.getActiveRuns(),
		// The chats another browser is running, which this one follows without sending.
		getChatsRunningElsewhere: () => chats.runningElsewhereIds(),
		setSessionModel: ( sessionId: string, model: AiModelId ) =>
			runs.setSessionModel( sessionId, model ),
		setSessionSiteAgent: ( sessionId: string, selection: SiteAgentSelection ) =>
			runs.setSessionSiteAgent( sessionId, selection ),
		setSessionSiteAgentModel: ( sessionId: string, model: string ) =>
			runs.setSessionSiteAgentModel( sessionId, model ),
		setSessionProvider: (
			sessionId: string,
			provider: ProviderId,
			model: AiModelId,
			thinking?: ThinkingSetting
		) => runs.setSessionProvider( sessionId, provider, model, thinking ),
		setSessionThinking: ( sessionId: string, model: AiModelId, thinking: ThinkingSetting ) =>
			runs.setSessionThinking( sessionId, model, thinking ),
		steerRun: ( runId: string, id: string, payload: StudioAiSessionInputPayload ) =>
			runs.steer( runId, id, payload ),
		interruptRun: ( runId: string ) => runs.interrupt( runId ),
		answerQuestion: (
			runId: string,
			answers: Record< string, string >,
			questionRequestId?: string
		) => runs.answer( runId, answers, questionRequestId ),
		readImage: async ( path: string ) => ( await readSavedImage( path ) ) ?? null,
	};
}

export type LiveBackend = ReturnType< typeof createLiveBackend >;
