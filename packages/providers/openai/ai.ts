import { __ } from '@wordpress/i18n';
import { NotConnectedError } from '../errors';
import { isUnauthorizedError, refusedCredentials } from '../refused-credentials';
import { describeRequestError } from '../request-errors';
import { openaiCatalog } from './catalog';
import { generateOpenaiImages } from './images';
import type { OpenaiConfig } from './config';
import type { AiConnection, ProviderServices } from '../types';

// Plan-sharing errors, said for the user.
const getPlanErrors = () => ( {
	subscription_sharing_usage_limit_exceeded: __(
		'You reached your ChatGPT plan’s usage limit. Manage usage at chatgpt.com/settings/usage.'
	),
	subscription_sharing_workplace_individual_usage_limit_exceeded: __(
		'You reached the usage limit your ChatGPT workspace sets. Ask its admin to raise it.'
	),
	subscription_sharing_user_not_eligible: __(
		'Your ChatGPT plan can’t be used in WordPress Studio.'
	),
} );

export const openaiAi: NonNullable< ProviderServices< OpenaiConfig >[ 'ai' ] > = {
	async model( config, modelId ): Promise< AiConnection > {
		if ( ! config ) {
			throw new NotConnectedError( 'Connect OpenAI with a ChatGPT plan or an API key.' );
		}
		const model = openaiCatalog.run( modelId );
		if ( ! model ) {
			throw new Error( `OpenAI does not serve ${ modelId }` );
		}
		return {
			piProvider: 'openai',
			apiKey: config.method === 'api-key' ? config.apiKey : config.accessToken,
			rewriteError: ( message ) => {
				const planError = Object.entries( getPlanErrors() ).find( ( [ code ] ) =>
					message.includes( code )
				)?.[ 1 ];
				if ( planError ) {
					return planError;
				}
				if ( /subscription_sharing_(?:usage|user)_unavailable/.test( message ) ) {
					return {
						message: __( 'ChatGPT plan usage is unavailable right now. Try again shortly.' ),
						retryable: true,
					};
				}
				if (
					isUnauthorizedError( message ) ||
					message.includes( 'subscription_sharing_invalid_user' )
				) {
					return config.method === 'api-key'
						? refusedCredentials( 'openai', 'api-key' )
						: refusedCredentials(
								'openai',
								'sign-in',
								__( 'Your ChatGPT sign-in no longer works. Connect ChatGPT again in Settings.' )
						  );
				}
				return describeRequestError( 'openai', message, {
					modelName: model.name,
					billingSite:
						config.method === 'api-key' ? 'platform.openai.com' : 'chatgpt.com/settings/usage',
				} );
			},
			model,
		};
	},
	listModels: openaiCatalog.listModels,
	selectModels: openaiCatalog.selectModels,
	generateImages: generateOpenaiImages,
};
