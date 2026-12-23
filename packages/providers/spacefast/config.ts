import { z } from 'zod';
import { secret } from '../secret';

export const spacefastConfigSchema = z.object( {
	apiKey: secret(),
	// When the key stops working, or null when it doesn't expire.
	expiresAt: z.string().nullable().optional(),
} );

export type SpacefastConfig = z.infer< typeof spacefastConfigSchema >;
