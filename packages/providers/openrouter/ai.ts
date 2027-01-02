import { __, sprintf } from '@wordpress/i18n';
import { NotConnectedError } from '../errors';
import { isUnauthorizedError, refusedCredentials } from '../refused-credentials';
import { describeRequestError, getErrorStatus } from '../request-errors';
import { OPENROUTER_API_URL, OPENROUTER_HEADERS } from './api';
import { listOpenrouterModels, selectOpenrouterModels } from './catalog';
import { OPENROUTER_MODEL_PREFIX } from './descriptor';
import type { OpenrouterConfig, OpenrouterPickedModel } from './config';
import type { AiModelId } from '../models';
import type { AiConnection, ProviderServices } from '../types';
import type { Api, Model } from '@earendil-works/pi-ai';

const CONTEXT_WINDOW = 200_000;
const MAX_TOKENS = 32_000;

// What pi knows of the model, or, for one newer than its catalog, what the user picked it with. The
// catalog is by far the largest of any provider's, so it loads with the first chat that needs it.
async function findModel(
	slug: string,
	picked?: OpenrouterPickedModel
): Promise< Model< Api > | undefined > {
	const { OPENROUTER_MODELS } = await import( '@earendil-works/pi-ai/providers/openrouter.models' );
	const known = ( OPENROUTER_MODELS as Partial< Record< string, Model< Api > > > )[ slug ];
	return (
		known ??
		( picked && {
			id: slug,
			name: picked.label,
			api: 'openai-completions',
			provider: 'openrouter',
			baseUrl: OPENROUTER_API_URL,
			reasoning: picked.reasoning,
			input: picked.images ? [ 'text', 'image' ] : [ 'text' ],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: picked.contextWindow,
			maxTokens: picked.maxTokens ?? MAX_TOKENS,
		} )
	);
}

export function rewriteOpenrouterError(
	message: string,
	modelName: string
): ReturnType< NonNullable< AiConnection[ 'rewriteError' ] > > {
	if ( isUnauthorizedError( message ) ) {
		return refusedCredentials( 'openrouter', 'api-key' );
	}
	const status = getErrorStatus( message );
	// Requests still running hold this much of the credits, so it clears once they end.
	if ( status === 402 && ! message.includes( 'openrouter_in_flight_budget' ) ) {
		return __(
			'Your OpenRouter credits ran out, or this key reached its credit limit. Add credits on openrouter.ai.'
		);
	}
	if ( status === 402 ) {
		return {
			message: __( 'OpenRouter is limiting requests on your key. Try again shortly.' ),
			retryable: true,
		};
	}
	// A 403 is also a budget, a region or a permission, which its message says.
	if ( status === 403 && /flagged|moderation/i.test( message ) ) {
		return __( 'OpenRouter’s moderation refused this request.' );
	}
	if ( /no endpoints found matching your (?:data policy|guardrail)/i.test( message ) ) {
		return sprintf(
			/* translators: %s: a model's name, such as Kimi K3 */
			__(
				'Your OpenRouter privacy settings rule out %s. Change them at openrouter.ai/settings/privacy, or pick another model.'
			),
			modelName
		);
	}
	return describeRequestError( 'openrouter', message, {
		modelName,
		billingSite: 'openrouter.ai',
	} );
}

export const openrouterAi: NonNullable< ProviderServices< OpenrouterConfig >[ 'ai' ] > = {
	async model( config, modelId: AiModelId ): Promise< AiConnection > {
		if ( ! config ) {
			throw new NotConnectedError( 'Connect OpenRouter by signing in or with an API key.' );
		}
		const slug = modelId.startsWith( OPENROUTER_MODEL_PREFIX )
			? modelId.slice( OPENROUTER_MODEL_PREFIX.length )
			: '';
		const model =
			slug &&
			( await findModel( slug, config.models?.find( ( picked ) => picked.slug === slug ) ) );
		if ( ! model ) {
			throw new Error( `OpenRouter does not serve ${ modelId }` );
		}
		return {
			piProvider: 'openrouter',
			apiKey: config.apiKey,
			headers: OPENROUTER_HEADERS,
			requestModelId: slug,
			rewriteError: ( message ) => rewriteOpenrouterError( message, model.name ),
			model: {
				...model,
				id: modelId,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: Math.min( model.contextWindow, CONTEXT_WINDOW ),
				maxTokens: Math.min( model.maxTokens, MAX_TOKENS ),
			},
		};
	},
	listModels: listOpenrouterModels,
	selectModels: selectOpenrouterModels,
};
