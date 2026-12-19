/**
 * Shared types for CLI events between CLI and Studio app.
 *
 * The CLI emits these events via the `_events` command, and Studio
 * subscribes to them to maintain its state without reading config files.
 */
import { z } from 'zod';
import { authTokenSchema } from '@studio/common/lib/auth-token-schema';
import { siteFileAccessSchema } from '@studio/common/lib/site-file-access';
import { siteOperationSchema } from '@studio/common/lib/site-operation';
import { sitePhpWorkersSchema } from '@studio/common/lib/site-php-workers';
import { syncEventSchema } from '@studio/common/lib/sync/activity';
import { wpEnvironmentTypeSchema } from '@studio/common/lib/wp-environment-type';
import { snapshotSchema } from '@studio/common/types/snapshot';

/**
 * Health of a site's local install.
 *
 *   - `ready`        a normal, fully-written site (the default).
 *   - `pulling`      a reprint pull is in flight, or was interrupted mid-flight: the site
 *                    directory may be partially written and must not be trusted.
 *   - `pull-failed`  the last reprint pull errored or was killed; recovered by re-running
 *                    `pull --path <site>` or `site delete`.
 */
export const siteStatusSchema = z.enum( [ 'ready', 'pulling', 'pull-failed' ] );

/**
 * Site data included in events. This is the data Studio needs to display sites.
 */
export const siteDetailsSchema = z.object( {
	id: z.string(),
	name: z.string(),
	path: z.string(),
	port: z.number(),
	url: z.string(),
	phpVersion: z.string(),
	fileAccess: siteFileAccessSchema.optional(),
	customDomain: z.string().optional(),
	enableHttps: z.boolean().optional(),
	adminUsername: z.string().optional(),
	adminPassword: z.string().optional(),
	adminEmail: z.string().optional(),
	isWpAutoUpdating: z.boolean().optional(),
	enableXdebug: z.boolean().optional(),
	phpWorkers: sitePhpWorkersSchema.optional(),
	enableDebugLog: z.boolean().optional(),
	enableDebugDisplay: z.boolean().optional(),
	enableScriptDebug: z.boolean().optional(),
	environmentType: wpEnvironmentTypeSchema.optional(),
	technicalSiteDirectory: z.string().optional(),
	// `site start` refuses a site that isn't `ready`, so the app disables starting it too.
	status: siteStatusSchema.optional(),
	landingPage: z.string().optional(),
	// The in-flight Studio operation holding the site, if any. The UI disables
	// the actions it blocks, so it stays correct even when the agent started it.
	operation: siteOperationSchema.optional(),
	// The folder the email the site sends is saved in.
	emailPath: z.string().optional(),
	phpMyAdminSupported: z.boolean().optional(),
	// Studio's own settings for the site.
	sortOrder: z.number().optional(),
	autoStart: z.boolean().optional(),
	hideFrontendAdminBar: z.boolean().optional(),
	// False when the user switched automatic checkpoints off for this site.
	checkpointsEnabled: z.boolean().optional(),
} );

export type SiteDetails = z.infer< typeof siteDetailsSchema >;

export const siteRuntimeStateSchema = z.enum( [ 'online', 'offline', 'recovery' ] );

export type SiteRuntimeState = z.infer< typeof siteRuntimeStateSchema >;

export const siteListItemSchema = siteDetailsSchema.extend( {
	running: z.boolean(),
	// `recovery` means a Studio recovery listener owns the site port after a failed
	// WordPress bootstrap. `running` stays true in that case so the error page is reachable.
	state: siteRuntimeStateSchema.optional(),
	recoveryError: z.string().optional(),
} );

export type SiteListItem = z.infer< typeof siteListItemSchema >;

export const siteListSchema = z.array( siteListItemSchema );

export enum SITE_EVENTS {
	CREATED = 'site-created',
	UPDATED = 'site-updated',
	DELETED = 'site-deleted',
	// An operation was claimed or released. Deliberately not `UPDATED`: that one
	// asserts whether the site is running and consumers treat it as
	// authoritative, which this event knows nothing about. Reusing it here is
	// what broke the startup performance metric.
	OPERATIONS_CHANGED = 'site-operations-changed',
	RECOVERY_STOP = 'site-recovery-stop',
}

export enum AUTH_EVENTS {
	LOGIN = 'auth-login',
	LOGOUT = 'auth-logout',
}

export enum SYNC_EVENTS {
	ACTIVITY = 'sync-activity',
}

export enum SNAPSHOT_EVENTS {
	CREATED = 'snapshot-created',
	UPDATED = 'snapshot-updated',
	DELETED = 'snapshot-deleted',
	DELETED_ALL = 'snapshot-deleted-all',
}

export const siteEventSchema = z.object( {
	event: z.enum( SITE_EVENTS ),
	siteId: z.string(),
	site: siteListItemSchema.omit( { running: true } ).optional(),
	running: z.boolean(),
} );

export type SiteEvent = z.infer< typeof siteEventSchema >;

export const snapshotEventSchema = z.union( [
	z.object( {
		event: z.literal( SNAPSHOT_EVENTS.DELETED_ALL ),
	} ),
	z.object( {
		event: z.enum( SNAPSHOT_EVENTS ),
		snapshot: snapshotSchema.optional(),
		snapshotUrl: z.string(),
	} ),
] );

export type SnapshotEvent = z.infer< typeof snapshotEventSchema >;

export const authEventSchema = z.object( {
	event: z.enum( AUTH_EVENTS ),
	token: authTokenSchema.optional(),
} );

export type AuthEvent = z.infer< typeof authEventSchema >;

/**
 * Socket-level schemas for events sent between daemon-client and the _events command.
 */
const siteSocketEventSchema = z.object( {
	event: z.enum( SITE_EVENTS ),
	data: z.object( {
		siteId: z.string(),
	} ),
} );

const snapshotSocketEventSchema = z.union( [
	z.object( {
		event: z.literal( SNAPSHOT_EVENTS.DELETED_ALL ),
	} ),
	z.object( {
		event: z.enum( SNAPSHOT_EVENTS ),
		data: z.object( {
			snapshotUrl: z.string(),
		} ),
	} ),
] );

const authSocketEventSchema = z.object( {
	event: z.enum( AUTH_EVENTS ),
	data: z.object( {
		token: authTokenSchema.optional(),
	} ),
} );

const syncSocketEventSchema = z.object( {
	event: z.literal( SYNC_EVENTS.ACTIVITY ),
	data: syncEventSchema,
} );

export const socketEventSchema = z.union( [
	siteSocketEventSchema,
	snapshotSocketEventSchema,
	authSocketEventSchema,
	syncSocketEventSchema,
] );
export type SocketEvent = z.infer< typeof socketEventSchema >;

/**
 * CLI stdout key-value pair schemas for events parsed by Studio's cli-events-subscriber.
 */
export const cliSiteEventSchema = z.object( {
	action: z.literal( 'keyValuePair' ),
	key: z.literal( 'site-event' ),
	value: z
		.string()
		.transform( ( val ) => JSON.parse( val ) )
		.pipe( siteEventSchema ),
} );

export const cliSnapshotEventSchema = z.object( {
	action: z.literal( 'keyValuePair' ),
	key: z.literal( 'snapshot-event' ),
	value: z
		.string()
		.transform( ( val ) => JSON.parse( val ) )
		.pipe( snapshotEventSchema ),
} );

export const cliAuthEventSchema = z.object( {
	action: z.literal( 'keyValuePair' ),
	key: z.literal( 'auth-event' ),
	value: z
		.string()
		.transform( ( val ) => JSON.parse( val ) )
		.pipe( authEventSchema ),
} );

export const cliSyncEventSchema = z.object( {
	action: z.literal( 'keyValuePair' ),
	key: z.literal( 'sync-event' ),
	value: z
		.string()
		.transform( ( val ) => JSON.parse( val ) )
		.pipe( syncEventSchema ),
} );

/**
 * Set by an app on the `site start` it spawns: the time (ms since the epoch) the user asked for the
 * start, so the CLI's `studio_site_start` event can include the app's side of it.
 */
export const SITE_START_REQUESTED_AT_ENV = 'STUDIO_SITE_START_REQUESTED_AT';
