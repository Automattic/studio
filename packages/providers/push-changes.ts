import { z } from 'zod';

/**
 * What a push that sent the database changed on the remote site. Only differences are listed, so an
 * empty report means the site's settings and content were already the same.
 */
export const pushChangesSchema = z.object( {
	// WordPress options by name, such as `blogname`; null for one that doesn't exist.
	options: z.array(
		z.object( {
			name: z.string(),
			before: z.string().nullable(),
			after: z.string().nullable(),
		} )
	),
	// Plugin files, such as `akismet/akismet.php`.
	plugins: z.object( {
		activated: z.array( z.string() ),
		deactivated: z.array( z.string() ),
	} ),
	// `type` is a post type, a taxonomy or `comment`.
	content: z.array(
		z.object( {
			type: z.string(),
			added: z.number(),
			updated: z.number(),
			removed: z.number(),
		} )
	),
} );

export type PushChanges = z.infer< typeof pushChangesSchema >;
