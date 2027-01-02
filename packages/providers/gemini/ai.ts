import { __, sprintf } from '@wordpress/i18n';
import { NotConnectedError } from '../errors';
import { refusedCredentials } from '../refused-credentials';
import { describeRequestError } from '../request-errors';
import { geminiCatalog } from './catalog';
import { generateGeminiImages } from './images';
import type { GeminiConfig } from './config';
import type { AiConnection, ProviderServices } from '../types';

export const geminiAi: NonNullable< ProviderServices< GeminiConfig >[ 'ai' ] > = {
	async model( config, modelId ): Promise< AiConnection > {
		if ( ! config ) {
			throw new NotConnectedError( 'Connect Google Gemini with an API key.' );
		}
		const model = geminiCatalog.run( modelId );
		if ( ! model ) {
			throw new Error( `Google Gemini does not serve ${ modelId }` );
		}
		return {
			piProvider: 'google',
			apiKey: config.apiKey,
			// Google answers a bad key with a 400, so its reason tells it apart.
			rewriteError: ( message ) =>
				/API_KEY_INVALID|UNAUTHENTICATED|reported as leaked/.test( message )
					? refusedCredentials( 'gemini', 'api-key' )
					: /free_tier\w*, limit: 0\b/.test( message )
					? sprintf(
							/* translators: %s: a model's name, such as Gemini 4 Neon */
							__(
								'Your Google Gemini key has no free use of %s. Turn on billing at aistudio.google.com, or pick another model.'
							),
							model.name
					  )
					: describeRequestError( 'gemini', message, {
							modelName: model.name,
							billingSite: 'aistudio.google.com',
					  } ),
			model,
		};
	},
	listModels: geminiCatalog.listModels,
	selectModels: geminiCatalog.selectModels,
	generateImages: generateGeminiImages,
};
