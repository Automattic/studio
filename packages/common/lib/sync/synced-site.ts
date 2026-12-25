import { pushChangesSchema } from '@studio/providers';
import { z } from 'zod';

// The remote site a push or pull synced with, as `studio push` and `studio pull` report it to
// the host that started them.
export const syncedSiteSchema = z.object( {
	name: z.string(),
	url: z.string(),
	isStaging: z.boolean().optional(),
	environmentType: z.string().nullish(),
	// What a push changed on it, when the provider could tell.
	changes: pushChangesSchema.optional(),
} );

export type SyncedSite = z.infer< typeof syncedSiteSchema >;

export function syncedSite( site: SyncedSite ): SyncedSite {
	return {
		name: site.name,
		url: site.url,
		...( 'isStaging' in site ? { isStaging: site.isStaging } : {} ),
		...( 'environmentType' in site ? { environmentType: site.environmentType } : {} ),
		...( site.changes ? { changes: site.changes } : {} ),
	};
}
