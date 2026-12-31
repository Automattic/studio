import {
	createCompleter,
	type Completer,
	type HostDesignModel,
	type ImageGenerator,
} from '@studio/agent/node';
import {
	describeAccount,
	readSelectedAiProvider,
	readSelectedImageProvider,
} from '@studio/common/lib/ai-settings';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readFreshProviderConfig } from '@studio/common/lib/provider-config';
import {
	canUsePaidAiModels,
	fetchStudioAssistantQuota,
	getTotalRemainingAiCredits,
} from '@studio/common/lib/studio-assistant-quota';
import { getStudioUserAgent as buildStudioUserAgent } from '@studio/common/lib/user-agent';
import {
	AI_PROVIDER_IDS,
	DEFAULT_PROVIDER_ID,
	generatesImages,
	getAiModels,
	getCheapAiModel,
	getDesignAiModel,
	getProvider,
	NotConnectedError,
	parseRemoteSite,
	type AiConnection,
	type AiModelId,
	type AiProviderId,
	type ProviderConfigs,
	type ProviderId,
	type SiteAgentOptions,
	type ThinkingLevel,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { isProviderConnected, readInlineConfig, readInlineWpcomToken } from 'cli/lib/providers';
import { LoggerError } from 'cli/logger';

export function getStudioUserAgent(): string {
	return buildStudioUserAgent(
		typeof __STUDIO_CLI_VERSION__ === 'string' ? __STUDIO_CLI_VERSION__ : undefined
	);
}

// The config to make requests with, renewed first when its credential is about to expire.
async function readUsableProviderConfig< Id extends ProviderId >(
	provider: Id
): Promise< ProviderConfigs[ Id ] | undefined > {
	return (
		readInlineConfig( provider ) ??
		( ( await readFreshProviderConfig( getProviderServices( provider ) ) ) as
			| ProviderConfigs[ Id ]
			| undefined )
	);
}

async function getPreferredReadyProvider(
	exclude?: AiProviderId
): Promise< AiProviderId | undefined > {
	for ( const provider of AI_PROVIDER_IDS ) {
		if ( provider !== exclude && ( await isProviderConnected( provider ) ) ) {
			return provider;
		}
	}
	return undefined;
}

// The default provider is the Studio sign-in: signing out of Studio leaves its chats to another
// connected provider. A provider the user picked asks to be connected again instead.
function fallsBackWhenNotReady( provider: AiProviderId ): boolean {
	return provider === DEFAULT_PROVIDER_ID;
}

export async function resolveUnavailableAiProvider(
	provider: AiProviderId
): Promise< AiProviderId | undefined > {
	if ( ( await isProviderConnected( provider ) ) || ! fallsBackWhenNotReady( provider ) ) {
		return undefined;
	}
	return getPreferredReadyProvider( provider );
}

export async function resolveInitialAiProvider(): Promise< AiProviderId > {
	if ( readInlineWpcomToken() ) {
		return 'wpcom';
	}

	const savedProvider = await readSelectedAiProvider();
	if ( savedProvider ) {
		if (
			( await isProviderConnected( savedProvider ) ) ||
			! fallsBackWhenNotReady( savedProvider )
		) {
			return savedProvider;
		}
		return ( await getPreferredReadyProvider( savedProvider ) ) ?? savedProvider;
	}

	return ( await getPreferredReadyProvider() ) ?? DEFAULT_PROVIDER_ID;
}

type ConnectOptions = { sessionId?: string; thinking?: ThinkingLevel };

async function connect< Id extends AiProviderId >(
	provider: Id,
	model: AiModelId,
	options: ConnectOptions
): Promise< AiConnection > {
	const ai = getProviderServices( provider ).ai;
	if ( ! ai ) {
		throw new LoggerError( `${ getProvider( provider ).label } offers no AI models.` );
	}
	return ai.model( await readUsableProviderConfig( provider ), model, options );
}

export async function resolveAiConnection(
	provider: AiProviderId,
	model: AiModelId,
	options: ConnectOptions = {}
): Promise< AiConnection > {
	try {
		return await connect( provider, model, options );
	} catch ( error ) {
		if ( error instanceof NotConnectedError ) {
			throw new LoggerError(
				sprintf(
					/* translators: 1: why the provider can't be used, 2: a provider id such as anthropic */
					__( '%1$s Use /connect %2$s to connect it.' ),
					error.message,
					provider
				)
			);
		}
		throw error;
	}
}

// The provider's cheapest model, for a short call beside a chat on `chat`. Nothing when the
// provider names none or the model can't be reached: the call is then skipped, not reported.
export async function resolveCheapAiConnection(
	chat: ChatModel,
	options: ConnectOptions = {}
): Promise< AiConnection | undefined > {
	const model = getCheapAiModel( chat.provider, chat.model );
	return model && connect( chat.provider, model, options ).catch( () => undefined );
}

// The remote site's own agent, which a chat that chose it talks to in place of the model.
export async function resolveSiteAgent(
	remoteSite: string,
	options: SiteAgentOptions
): Promise< AiConnection > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	const agent = getProviderServices( provider ).sites?.agent;
	if ( ! identifier || ! agent ) {
		throw new Error( `No site agent for ${ remoteSite }` );
	}
	return agent( await readUsableProviderConfig( provider ), identifier, options );
}

async function bindImageGenerator< Id extends AiProviderId >(
	provider: Id
): Promise< ImageGenerator | undefined > {
	const generateImages = getProviderServices( provider ).ai?.generateImages;
	const config = generateImages && ( await readUsableProviderConfig( provider ) );
	if ( ! generateImages || ! config || ! generatesImages( provider, config ) ) {
		return undefined;
	}
	return ( requests, onResult ) => generateImages( config, requests, onResult );
}

interface ChatModel {
	provider: AiProviderId;
	model: AiModelId;
}

// The model that designs a site on the provider: its design model, or the chat's when the user
// left that one out.
async function resolveDesignModel(
	provider: AiProviderId,
	chat?: ChatModel
): Promise< AiModelId | undefined > {
	const account = describeAccount( provider, await readUsableProviderConfig( provider ) );
	if ( ! account.connected ) {
		return undefined;
	}
	return (
		getDesignAiModel( provider, account ) ??
		( chat?.provider === provider ? chat.model : undefined )
	);
}

export async function resolveCompleter(
	chat?: ChatModel,
	picked?: string
): Promise< Completer | undefined > {
	const provider = picked ? AI_PROVIDER_IDS.find( ( id ) => id === picked ) : chat?.provider;
	if ( ! provider ) {
		throw new Error( `"${ picked }" is not an id from design_models.` );
	}
	const model = await resolveDesignModel( provider, chat );
	return model && createCompleter( await resolveAiConnection( provider, model ) );
}

async function hasAiCreditsToSpend(): Promise< boolean > {
	const token = await readAuthToken();
	const quota = token && ( await fetchStudioAssistantQuota( token.accessToken ) );
	return Boolean(
		quota && canUsePaidAiModels( quota, token.email ) && getTotalRemainingAiCredits( quota ) !== 0
	);
}

async function describeDesignModel(
	provider: AiProviderId,
	model: AiModelId | undefined
): Promise< HostDesignModel[] > {
	return model
		? [
				{
					id: provider,
					provider: getProvider( provider ).label,
					label:
						getAiModels( provider )
							.find( ( { id } ) => id === model )
							?.label() ?? ( await resolveAiConnection( provider, model ) ).model.name,
				},
		  ]
		: [];
}

// The chat's provider designs with its own model unless the user picks WordPress.com's, offered
// when their account can pay for it. Without a chat of Studio's, only that one is.
export async function resolveDesignModels( chat?: ChatModel ): Promise< HostDesignModel[] > {
	const own = chat
		? await describeDesignModel( chat.provider, await resolveDesignModel( chat.provider, chat ) )
		: [];
	if ( chat?.provider === DEFAULT_PROVIDER_ID || ! ( await hasAiCreditsToSpend() ) ) {
		return own;
	}
	const strong = await resolveDesignModel( DEFAULT_PROVIDER_ID );
	return [ ...( await describeDesignModel( DEFAULT_PROVIDER_ID, strong ) ), ...own ];
}

// Image generation from the provider picked for it, otherwise from the chat's provider when it
// offers it, otherwise from the first connected provider that does.
export async function resolveImageGenerator(
	chatProvider?: AiProviderId
): Promise< ImageGenerator | undefined > {
	const providers = new Set( [
		await readSelectedImageProvider(),
		chatProvider,
		...AI_PROVIDER_IDS,
	] );
	for ( const provider of providers ) {
		const generator = provider && ( await bindImageGenerator( provider ) );
		if ( generator ) {
			return generator;
		}
	}
	return undefined;
}
