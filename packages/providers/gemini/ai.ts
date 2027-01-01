import { NotConnectedError } from '../errors';
import { refusedCredentials } from '../refused-credentials';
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
				/API_KEY_INVALID|UNAUTHENTICATED/.test( message )
					? refusedCredentials( 'gemini', 'api-key' )
					: undefined,
			model,
		};
	},
	listModels: geminiCatalog.listModels,
	selectModels: geminiCatalog.selectModels,
	generateImages: generateGeminiImages,
};
