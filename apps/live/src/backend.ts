import { LiveAgentRuns } from './agent/runs';
import { readSavedImage } from './agent/platform';
import { LiveChats, type ChatSite } from './chats';
import type { LiveSignIn } from './auth';
import type { WpCliAsset } from './ssh';
import type { AgentRunEvent } from '@studio/agent/protocol/agent-events';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';
import type { AiSessionMetadata } from '@studio/agent/protocol/sessions/types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { AiModelId, ProviderId } from '@studio/providers';

// What the backend tells every page: an agent run's event, a chat that changed on the service
// (the list, with no id), or that the chats of a run stopped by a closed worker need a reload.
export type LiveBackendEvent =
	| { type: 'agent'; event: AgentRunEvent }
	| { type: 'chats'; sessionId?: string };

export interface LiveBackendOptions {
	wpCli: WpCliAsset;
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
	let timer: ReturnType< typeof setTimeout > | undefined;

	const refresh = async () => {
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
			signedIn = !! signIn;
			await refresh();
		},
		getSessions: () => chats.list(),
		getSession: ( sessionId: string ) => chats.load( sessionId ),
		createSession: ( site?: ChatSite ) => runs.createSession( site ),
		updateSessionMetadata: ( sessionId: string, patch: AiSessionMetadata ) =>
			chats.updateMetadata( sessionId, patch ),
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
		answerQuestion: ( runId: string, answers: Record< string, string > ) =>
			runs.answer( runId, answers ),
		readImage: async ( path: string ) => ( await readSavedImage( path ) ) ?? null,
	};
}

export type LiveBackend = ReturnType< typeof createLiveBackend >;
