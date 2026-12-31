import { GOOGLE_MODELS } from '@earendil-works/pi-ai/providers/google.models';
import { fetchModelList, piCatalog, versionOf } from '../catalog';
import { GEMINI_AI_MODELS } from './descriptor';
import type { GeminiConfig } from './config';

export const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Gemini chat models, such as `gemini-3.8-flash`, `gemini-3.1-flash-lite-preview`,
 * `gemini-4-carbon` or `gemini-helium`, whose id is only its name, rather than an alias
 * (`gemini-flash-latest`) or a model made for one task (`…-computer-use-…`). The newest of Studio's
 * families (Helium, Neon, Carbon) are recommended.
 */
export const geminiCatalog = piCatalog< GeminiConfig >( {
	piModels: GOOGLE_MODELS,
	parse( id ) {
		const [ , name ] = /^gemini-([a-z]+)$/.exec( id ) ?? [];
		if ( name ) {
			return { family: name, version: 0 };
		}
		const [ , major, minor, family ] =
			/^gemini-(\d+)(?:\.(\d+))?-([a-z]+(?:-lite)?)(?:-preview)?$/.exec( id ) ?? [];
		return major ? { family, version: versionOf( major, minor ) } : undefined;
	},
	studioModels: GEMINI_AI_MODELS,
	async listAccountModels( config ) {
		const body = await fetchModelList< { models?: { name: string }[] } >(
			`${ GEMINI_MODELS_URL }?pageSize=1000`,
			{ 'x-goog-api-key': config.apiKey }
		);
		return body?.models?.map( ( { name } ) => ( { id: name.replace( /^models\//, '' ) } ) );
	},
	notConnected: 'Connect Google Gemini to see its models.',
} );
