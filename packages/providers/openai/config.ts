import { z } from 'zod';
import { secret } from '../secret';
import { pickedModelsSchema } from '../picked-models';

export const openaiConfigSchema = z.discriminatedUnion( 'method', [
	z.object( {
		method: z.literal( 'chatgpt' ),
		// The OAuth client OpenAI registered for this sign-in.
		clientId: z.string().min( 1 ),
		// The callback path OpenAI bound that client to. A client saved without it may be
		// bound to an address Studio no longer uses, so the next sign-in registers a new one.
		redirectPath: z.string().optional(),
		accessToken: secret(),
		refreshToken: secret(),
		// When the access token stops working; the refresh token renews it, so the
		// config itself doesn't expire.
		accessTokenExpiresAt: z.number(),
		email: z.string().optional(),
		models: pickedModelsSchema,
	} ),
	z.object( {
		method: z.literal( 'api-key' ),
		apiKey: secret(),
		models: pickedModelsSchema,
	} ),
] );

export type OpenaiConfig = z.infer< typeof openaiConfigSchema >;

export type ChatgptConfig = Extract< OpenaiConfig, { method: 'chatgpt' } >;
