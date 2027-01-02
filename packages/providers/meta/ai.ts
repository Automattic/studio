import { NotConnectedError } from '../errors';
import { isUnauthorizedError, refusedCredentials } from '../refused-credentials';
import { describeRequestError } from '../request-errors';
import { metaCatalog } from './catalog';
import { generateMetaImages } from './images';
import type { MetaConfig } from './config';
import type { AiConnection, ProviderServices } from '../types';

export const metaAi: NonNullable< ProviderServices< MetaConfig >[ 'ai' ] > = {
	async model( config, modelId ): Promise< AiConnection > {
		if ( ! config ) {
			throw new NotConnectedError( 'Connect Meta with an API key.' );
		}
		const model = metaCatalog.run( modelId );
		if ( ! model ) {
			throw new Error( `Meta does not serve ${ modelId }` );
		}
		return {
			piProvider: 'meta',
			apiKey: config.apiKey,
			rewriteError: ( message ) =>
				isUnauthorizedError( message )
					? refusedCredentials( 'meta', 'api-key' )
					: describeRequestError( 'meta', message, {
							modelName: model.name,
							billingSite: 'dev.meta.ai',
					  } ),
			model,
		};
	},
	listModels: metaCatalog.listModels,
	selectModels: metaCatalog.selectModels,
	generateImages: generateMetaImages,
};
