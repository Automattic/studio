import { z } from 'zod';
import { secret } from '../secret';
import { pickedModelsSchema } from '../picked-models';

export const geminiConfigSchema = z.object( {
	method: z.literal( 'api-key' ),
	apiKey: secret(),
	models: pickedModelsSchema,
} );

export type GeminiConfig = z.infer< typeof geminiConfigSchema >;
