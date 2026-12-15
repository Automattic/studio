import { z } from 'zod';
import { secret } from '../secret';

export const wpcomConfigSchema = z.object( {
	token: secret(),
	// When the token stops working, in milliseconds since the epoch.
	expiresAt: z.number().optional(),
	// The account the token belongs to, Studio's signed-in user.
	user: z.object( { id: z.number(), email: z.string(), displayName: z.string() } ).optional(),
	enabledModelIds: z
		.array( z.enum( [ 'fast', 'balanced', 'strong' ] ) )
		.nonempty()
		.optional(),
} );

export type WpcomConfig = z.infer< typeof wpcomConfigSchema >;
