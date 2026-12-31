import { META_MODELS } from '@earendil-works/pi-ai/providers/meta.models';
import { fetchModelList, piCatalog, versionOf } from '../catalog';
import { META_AI_MODELS } from './descriptor';
import type { MetaConfig } from './config';

export const MODELS_URL = 'https://api.meta.ai/v1/models';

/**
 * Muse models, such as `muse-spark-1.3`, the newest of Studio's families (Spark, Wonder)
 * recommended.
 */
export const metaCatalog = piCatalog< MetaConfig >( {
	piModels: META_MODELS,
	parse( id ) {
		const [ , family, major, minor ] = /^muse-([a-z]+)-(\d+)\.(\d+)$/.exec( id ) ?? [];
		return family ? { family, version: versionOf( major, minor ) } : undefined;
	},
	studioModels: META_AI_MODELS,
	async listAccountModels( config ) {
		const body = await fetchModelList< { data?: { id: string }[] } >( MODELS_URL, {
			Authorization: `Bearer ${ config.apiKey }`,
		} );
		return body?.data?.map( ( { id } ) => ( { id } ) );
	},
	notConnected: 'Connect Meta to see its models.',
} );
