import { __ } from '@wordpress/i18n';
import { NotConnectedError } from '../errors';
import { refusedCredentials } from '../refused-credentials';
import { describeRequestError } from '../request-errors';
import { xaiCatalog } from './catalog';
import { generateXaiImages } from './images';
import type { XaiConfig } from './config';
import type { AiConnection, ProviderServices } from '../types';

// Errors by HTTP status, said for the user.
const getErrors = ( method: XaiConfig[ 'method' ] ): Record< number, string > =>
	method === 'grok'
		? {
				402: __(
					'This Grok account has no credits left. Add credits or get SuperGrok on grok.com.'
				),
				403: __( 'Your Grok or X plan can’t be used in WordPress Studio.' ),
				429: __( 'You reached your Grok plan’s usage limit. Check your usage on grok.com.' ),
		  }
		: {
				402: __( 'This xAI account has no credits left. Add credits in the xAI Console.' ),
				403: __( 'xAI refused the API key. Check its permissions and credits in the xAI Console.' ),
		  };

export const xaiAi: NonNullable< ProviderServices< XaiConfig >[ 'ai' ] > = {
	async model( config, modelId ): Promise< AiConnection > {
		if ( ! config ) {
			throw new NotConnectedError( 'Connect xAI with a Grok plan or an API key.' );
		}
		const model = xaiCatalog.run( modelId );
		if ( ! model ) {
			throw new Error( `xAI does not serve ${ modelId }` );
		}
		return {
			piProvider: 'xai',
			apiKey: config.method === 'grok' ? config.accessToken : config.apiKey,
			rewriteError: ( message ) => {
				const status = message.match( /^xai API error \((\d+)\)/ )?.[ 1 ];
				if ( config.method === 'grok' && status === '401' ) {
					return refusedCredentials(
						'xai',
						'sign-in',
						__( 'Your Grok sign-in no longer works. Connect xAI again in Settings.' )
					);
				}
				// xAI answers a key it doesn't know with a 400.
				if (
					config.method === 'api-key' &&
					( status === '401' || ( status === '400' && /incorrect api key/i.test( message ) ) )
				) {
					return refusedCredentials( 'xai', 'api-key' );
				}
				const described = describeRequestError( 'xai', message, {
					modelName: model.name,
					billingSite: config.method === 'grok' ? 'grok.com' : 'console.x.ai',
				} );
				// A 403 is also a reply the filter stopped or a region xAI doesn't serve.
				return status === '403' && described
					? described
					: ( status && getErrors( config.method )[ Number( status ) ] ) || described;
			},
			model,
		};
	},
	listModels: xaiCatalog.listModels,
	selectModels: xaiCatalog.selectModels,
	generateImages: generateXaiImages,
};
