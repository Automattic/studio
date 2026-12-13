import { z } from 'zod';
import { secret } from '../secret';

export const spacefastConfigSchema = z.object( {
	apiKey: secret(),
	clientId: z.string().optional(),
	refreshToken: secret().optional(),
	accessTokenExpiresAt: z.number().optional(),
	// Only legacy API keys expire without a way to renew them.
	expiresAt: z.string().nullable().optional(),
} );

export type SpacefastConfig = z.infer< typeof spacefastConfigSchema >;
