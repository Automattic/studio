import './platform';
import { createBrowserAgent } from '@studio/agent/browser';
import { createStudioChatRuntime, registerChatAgentRuntime } from '@studio/agent/core/chat-agents';
import { STUDIO_AGENT, type ChatAgentHost } from '@studio/agent/protocol/chat-agents';
import { resolveSessionModelForProvider } from '@studio/agent/protocol/sessions/model';
import {
	canUsePaidAiModels,
	fetchStudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { getProvider, parseRemoteSite } from '@studio/providers';
import { createSiteChatRuntime, wpcomAi } from '@studio/providers/wpcom/browser';
import { openSite, type WpCliAsset } from '../ssh';
import { readAgentSettings } from '../user-settings';
import type { LiveSignIn } from '../auth';
import type { StudioAgentHost } from '@studio/agent/browser';

interface LiveTurnHost extends ChatAgentHost {
	signIn: LiveSignIn;
	agentHost: StudioAgentHost;
	wpCli: WpCliAsset;
}

registerChatAgentRuntime( 'site', createSiteChatRuntime() );
registerChatAgentRuntime(
	STUDIO_AGENT.runtime,
	createStudioChatRuntime( {
		host( { host, append, emit } ) {
			const { signIn, agentHost, wpCli } = host as LiveTurnHost;
			return {
				...agentHost,
				ui: {
					showArtifact: async ( artifact ) => {
						await append( { type: 'custom', customType: 'studio.chat_artifact', data: artifact } );
						emit( { type: 'chat.artifact', timestamp: new Date().toISOString(), artifact } );
					},
					reloadPreview: () =>
						emit( { type: 'preview.reload', timestamp: new Date().toISOString() } ),
				},
				openLiveSite: async ( site ) => {
					const { provider, identifier } = parseRemoteSite( site );
					const url = ( await host.getActiveSite() )?.url;
					if ( provider !== 'wpcom' || ! identifier || ! url ) return undefined;
					let signingIn = false;
					const connecting = ( on: boolean ) =>
						emit( {
							type: 'site.connecting',
							timestamp: new Date().toISOString(),
							connecting: on,
						} );
					return openSite( signIn.token, { id: Number( identifier ), url }, wpCli, () => {
						signingIn = true;
						connecting( true );
					} ).finally( () => signingIn && connecting( false ) );
				},
			};
		},
		async model( { host, entries, append } ) {
			const { signIn } = host as LiveTurnHost;
			const quota = await fetchStudioAssistantQuota( signIn.token );
			const model = resolveSessionModelForProvider( entries, 'wpcom', {
				canUsePaidModels: canUsePaidAiModels( quota, signIn.user.email ),
				account: { connected: true, ...getProvider( 'wpcom' ).account!.describe( signIn ) },
			} );
			await append( { type: 'custom', customType: 'studio.session_context', data: { model } } );
			return model;
		},
		connect: ( model, { host, sessionId } ) =>
			wpcomAi.model( ( host as LiveTurnHost ).signIn, model, { sessionId } ),
		async runPi( host, options ) {
			const settings = await readAgentSettings();
			return createBrowserAgent( { host } ).runTurn( {
				...options,
				userInstructions: settings.instructions,
				userSkills: settings.skills.map( ( { name, description } ) => ( {
					name,
					description,
					directory: name,
				} ) ),
				autoMode: settings.autoMode,
				onEvent: options.onEvent as Parameters<
					ReturnType< typeof createBrowserAgent >[ 'runTurn' ]
				>[ 0 ][ 'onEvent' ],
			} );
		},
	} )
);

export function createLiveChatHost( host: LiveTurnHost ): ChatAgentHost {
	return host;
}
