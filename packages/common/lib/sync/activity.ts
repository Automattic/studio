import { z } from 'zod';

// Phases a push moves through: Studio builds the archive, or renders a static copy from the
// running site, then the provider takes over (`PushStatus`).
const PUSH_PHASES = [
	'creatingBackup',
	'startingSite',
	'generatingStaticSite',
	'stoppingSite',
	'uploading',
	'waitingForRemote',
	'creatingRemoteBackup',
	'applyingChanges',
	'finishing',
	'launching',
] as const;
export type PushPhase = ( typeof PUSH_PHASES )[ number ];

const syncDirectionSchema = z.enum( [ 'push', 'pull', 'preview', 'import' ] );

// The provider a push or pull goes to; absent from builds before Spacefast, which only sync with
// WordPress.com.
const provider = z.string().optional();
// The connected site a push or pull targets, once the command knows it.
const remoteSiteId = z.union( [ z.number(), z.string() ] ).optional();

/**
 * What a sync is doing, as published by the CLI command running it. Every UI renders this, so a
 * sync looks the same whether a button, the agent or a terminal started it.
 */
const syncActivitySchema = z.discriminatedUnion( 'kind', [
	z.object( {
		kind: z.literal( 'pending' ),
		direction: syncDirectionSchema,
		message: z.string().optional(),
		progress: z.number().optional(),
		// How far a push has got; gates cancelling it (`canCancelPush`).
		phase: z.enum( PUSH_PHASES ).optional(),
		// The CLI logger action behind a pull or preview message; gates cancelling it
		// (`canCancelPull` / `canCancelPreview`).
		action: z.string().optional(),
		// The preview site a preview update is refreshing; absent while creating one.
		hostname: z.string().optional(),
		remoteSiteId,
		provider,
	} ),
	z.object( {
		kind: z.literal( 'success' ),
		direction: syncDirectionSchema,
		provider,
		remoteSiteId,
		// Something the user should know about a sync that worked, e.g. a pulled site too big to push.
		warning: z.string().optional(),
	} ),
	z.object( {
		kind: z.literal( 'cancelled' ),
		direction: syncDirectionSchema,
		provider,
		remoteSiteId,
	} ),
	z.object( {
		kind: z.literal( 'error' ),
		direction: syncDirectionSchema,
		provider,
		remoteSiteId,
		message: z.string(),
		// A short description for a notice when the full message belongs in a panel.
		summary: z.string().optional(),
		// Why it failed, when the command names it: `live_changed` for a push refused because
		// the live site changed since the last sync.
		code: z.string().optional(),
		// The pull reached the local site, and only restarting the site failed.
		localChangesApplied: z.boolean().optional(),
		// The pull stopped after it started writing to the local site.
		localSiteIncomplete: z.boolean().optional(),
	} ),
] );

export type SyncActivity = z.infer< typeof syncActivitySchema >;
export type SyncDirection = z.infer< typeof syncDirectionSchema >;

export const syncEventSchema = z.object( {
	siteId: z.string(),
	activity: syncActivitySchema,
} );

export type SyncEvent = z.infer< typeof syncEventSchema >;
