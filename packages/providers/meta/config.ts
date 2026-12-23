import { z } from 'zod';
import { secret } from '../secret';
import { pickedModelsSchema } from '../picked-models';

export const metaConfigSchema = z.object( {
	apiKey: secret(),
	models: pickedModelsSchema,
} );

export type MetaConfig = z.infer< typeof metaConfigSchema >;
