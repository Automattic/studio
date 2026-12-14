import { z } from 'zod';
import { secret } from '../secret';
import { pickedModelsSchema } from '../picked-models';

export const xaiConfigSchema = z.discriminatedUnion( 'method', [
	// A SuperGrok or X Premium sign-in, billed to that subscription. The refresh
	// token renews the access token, so the config itself doesn't expire.
	z.object( {
		method: z.literal( 'grok' ),
		accessToken: secret(),
		refreshToken: secret(),
		accessTokenExpiresAt: z.number(),
		models: pickedModelsSchema,
	} ),
	z.object( {
		method: z.literal( 'api-key' ),
		apiKey: secret(),
		models: pickedModelsSchema,
	} ),
] );

export type XaiConfig = z.infer< typeof xaiConfigSchema >;
