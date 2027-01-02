import { z } from 'zod';
import { siteDetailsSchema, siteStatusSchema } from '@studio/common/lib/cli-events';
import { captureException } from '@studio/common/lib/error-reporting';
import { siteOperationSchema } from '@studio/common/lib/site-operation';
import { snapshotSchema } from '@studio/common/types/snapshot';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';

/**
 * The shape of `~/.studio/config.json`. Each top-level key is a section, parsed on its own so a
 * broken section can't take the others down (see `./store.ts`). Sections are loose: a build that
 * rewrites one keeps the fields a newer build added, so adding a field needs no version bump.
 */

// Bump only when existing data changes shape, with a step in `./migrations.ts`.
export const CONFIG_VERSION = 2;

const optional = < T extends z.ZodType >( schema: T ) => schema.optional().catch( undefined );

const reported = new Set< string >();

// Every read parses the file again, so each problem is reported once per process.
export function reportOnce( message: string ): void {
	if ( ! reported.has( message ) ) {
		reported.add( message );
		captureException( new Error( message ) );
	}
}

// Leaves out the entries that don't parse instead of failing the whole list. The store writes
// them back as they were, so a newer or damaged entry is never lost.
function tolerantArray< T extends z.ZodType >( item: T ) {
	return z.array( z.unknown() ).transform( ( entries ) =>
		entries.flatMap( ( entry ) => {
			const parsed = item.safeParse( entry );
			if ( ! parsed.success ) {
				reportOnce( `Ignored an invalid config entry: ${ parsed.error.message }` );
				return [];
			}
			return [ parsed.data as z.output< T > ];
		} )
	);
}

const installSchema = z.looseObject( {
	// Anonymous Tracks install id. See `docs/design-docs/analytics-tracks.md`.
	analyticsId: optional( z.string() ),
	sentryUserId: optional( z.string() ),
	// Keys the ids logged-in Tracks events carry in place of the anonymous ones. Never sent.
	accountTracksKey: optional( z.string() ),
	// The stable id providers' sign-ins name this computer with.
	signInHostId: optional( z.string() ),
	// The `studio` command the Desktop app installed: its version, and the launcher it runs, which
	// goes away with the app. Other CLIs (e.g. an npm install that comes first on PATH) compare
	// themselves with it.
	desktopCli: optional( z.object( { version: z.string(), launcherPath: z.string() } ) ),
} );

const providersSchema = z.looseObject( {
	// The AI provider Studio Code runs on. A plain string so a provider a newer build added
	// degrades gracefully; readers go through `normalizeProviderId`.
	selected: optional( z.string() ),
	// The provider picked for image generation; absent picks it automatically.
	selectedImage: optional( z.string() ),
	// Each provider's config, checked against its provider's schema in `../provider-config.ts`.
	configs: z.record( z.string(), z.unknown() ).catch( {} ).default( {} ),
	// What each provider kept when it rejected its config (its descriptor's `remember`).
	remembered: z.record( z.string(), z.record( z.string(), z.string() ) ).catch( {} ).default( {} ),
} );

// Read field by field in `../user-settings/user-preferences.ts`, which falls back to each default.
const preferencesSchema = z.looseObject( {
	// WordPress.com site IDs removed from the sidebar, by account.
	hiddenWpcomSites: optional( z.record( z.string(), z.array( z.number() ) ) ),
	locale: optional( z.string() ),
	analyticsOptOut: optional( z.boolean() ),
	selectedSkills: optional( z.array( z.string() ) ),
	// False when the user switched their global agent instructions off.
	globalInstructionsEnabled: optional( z.boolean() ),
	// The experimental features the user turned on or off, by id (`../experimental-features.ts`).
	experimentalFeatures: optional( z.record( z.string(), z.boolean() ) ),
	onboardingCompleted: optional( z.boolean() ),
	// The person has seen that usage statistics are linked to their WordPress.com account, at
	// onboarding or in the one-time notice. Until then, logged-in events stay anonymous.
	usageNoticeSeen: optional( z.boolean() ),
	onboardingHints: optional( z.record( z.string(), z.unknown() ) ),
	// False when the user switched automatic checkpoints off for every site.
	checkpointsEnabled: optional( z.boolean() ),
} );

export const siteConnectionSchema = z.looseObject( {
	preview: z.literal( true ).optional(),
	provider: z.string(),
	// The account the connection belongs to, for providers whose sites depend on the signed-in
	// account (the WordPress.com user id).
	account: z.string().optional(),
	site: z.record( z.string(), z.unknown() ),
	lastPushTimestamp: z.string().nullable().default( null ),
	lastPullTimestamp: z.string().nullable().default( null ),
	// The last pull or push that included the database, which the live-changes check compares
	// with. Null when every sync since this was recorded left the database out; absent on
	// connections saved before it was recorded.
	lastDatabaseSyncTimestamp: z.string().nullable().optional(),
	// Set when a server checkpoint put back an older live database, until the next database sync.
	databaseRestored: z.boolean().optional(),
	localVersionId: z.string().nullable().optional(),
} );

export type SiteConnection = z.infer< typeof siteConnectionSchema >;

// Hosted sites explicitly added to the sidebar, independent of publishing connections.
const savedRemoteSiteSchema = z.looseObject( {
	account: z.string().optional(),
	provider: z.string(),
	site: z.record( z.string(), z.unknown() ),
} );

// Sites from before the PHP version could be picked don't have one, and ran on 8.0. This is the
// closest version still supported.
const PHP_VERSION_WHEN_UNKNOWN: SupportedPHPVersion = '8.3';

export const configSiteSchema = siteDetailsSchema
	.omit( { emailPath: true, phpMyAdminSupported: true } )
	.extend( {
		url: z.string().optional(),
		phpVersion: z.string().default( PHP_VERSION_WHEN_UNKNOWN ),
		tracksId: z.string().optional(),
		latestCliPid: z.number().optional(),
		// True once a full reprint pull has completed at least once.
		importComplete: z.boolean().optional(),
		status: siteStatusSchema.default( 'ready' ).optional(),
		// The in-flight Studio operation holding this site. Transient, unlike `status`: once its
		// owning process is gone it's reclaimed on the next acquire. See `cli/lib/site-operations`.
		operation: siteOperationSchema.optional(),
		pendingPortChange: z
			.object( {
				wasRunning: z.boolean(),
				hostsDomain: z.string().nullable().optional(),
				database: z
					.object( {
						folder: z.string(),
						sqliteFile: z.string().optional(),
						phpDump: z.boolean().optional(),
					} )
					.optional(),
			} )
			.optional(),
		sortOrder: optional( z.number() ),
		autoStart: optional( z.boolean() ),
		hideFrontendAdminBar: optional( z.boolean() ),
		checkpointsEnabled: optional( z.boolean() ),
		connections: z.array( siteConnectionSchema ).catch( [] ).optional(),
		// The day's runtime adoption stat, so it's bumped once a day per site.
		runtimeStat: optional( z.object( { bumpedAt: z.number(), stat: z.string() } ) ),
	} )
	.loose();

export type ConfigSite = z.infer< typeof configSiteSchema >;

const sessionPlacementSchema = z.discriminatedUnion( 'kind', [
	z.object( {
		kind: z.literal( 'site' ),
		siteId: z.string(),
		sitePath: z.string(),
		siteName: z.string(),
	} ),
	// A remote site the chat works on directly: `siteId` is `formatRemoteSite`'s
	// `<provider>:<id>`. Builds before it read the placement as missing.
	z.object( {
		kind: z.literal( 'remote' ),
		siteId: z.string(),
		siteName: z.string(),
		url: z.string(),
	} ),
] );

export type SessionPlacement = z.infer< typeof sessionPlacementSchema >;

const configSessionSchema = z.looseObject( {
	archived: optional( z.boolean() ),
	skipConfirmations: optional( z.boolean() ),
	// A name the user gave the chat, in place of its first prompt.
	title: optional( z.string() ),
	// A turn finished that nobody has looked at yet.
	unread: optional( z.boolean() ),
	// The site the session created or works on.
	placement: optional( sessionPlacementSchema ),
} );

export type ConfigSession = z.infer< typeof configSessionSchema >;

const updateCheckSchema = z.object( { lastChecked: z.number(), latestVersion: z.string() } );

const statsSchema = z.looseObject( {
	// When each stat was last bumped, by stat group, so a daily or weekly stat is bumped once.
	lastBump: z.record( z.string(), z.record( z.string(), z.number() ) ).catch( {} ).default( {} ),
} );

const windowBoundsSchema = z.object( {
	x: z.number(),
	y: z.number(),
	width: z.number(),
	height: z.number(),
	isFullScreen: z.boolean().optional(),
} );

export type WindowBounds = z.infer< typeof windowBoundsSchema >;

const promptResultSchema = z.object( {
	response: z.enum( [ 'yes', 'no' ] ),
	dontAskAgain: z.boolean(),
} );

// State only the Desktop app writes.
const desktopSchema = z.looseObject( {
	windowBounds: optional( windowBoundsSchema ),
	siteMentionCursors: optional(
		z.record( z.string(), z.object( { at: z.string(), ids: z.array( z.string() ) } ) )
	),
	siteReplyCursors: optional(
		z.record( z.string(), z.object( { at: z.string(), ids: z.array( z.string() ) } ) )
	),
	// A direct chat message can arrive in both feeds, with different timestamps.
	siteChatAlertIds: optional( z.record( z.string(), z.array( z.string() ) ) ),
	devToolsOpen: optional( z.boolean() ),
	wapuuScore: optional( z.number() ),
	lastNightlyUpdateCheck: optional( z.number() ),
	nightlyPromptResult: optional( promptResultSchema ),
	promptWindowsSpeedUpResult: optional(
		promptResultSchema.extend( {
			appVersion: z.string(),
			includesPhp: z.boolean().optional(),
		} )
	),
	dontShowArm64Warning: optional( z.boolean() ),
	// The user removed the `studio` command, so Studio doesn't install it again.
	cliUserUninstalled: optional( z.boolean() ),
} );

// State only the CLI reads.
const cliSchema = z.looseObject( {
	updateCheck: optional( updateCheckSchema ),
	// Same as `updateCheck`, for standalone installs that check the CDN endpoint.
	standaloneUpdateCheck: optional( updateCheckSchema ),
	lastDependencyCheckTime: optional( z.number() ),
	// When the one-time Terms of Service notice was shown (ms).
	tosNoticeShownAt: optional( z.number() ),
	// Studio Code's terminal notifications: true always, false never, absent where the terminal shows them.
	terminalNotifications: optional( z.boolean() ),
} );

// The sections that are lists, by the schema of an entry.
export const CONFIG_LISTS = {
	sites: configSiteSchema,
	snapshots: snapshotSchema.loose(),
	remoteSites: savedRemoteSiteSchema,
};

export const CONFIG_SECTIONS = {
	install: installSchema.catch( {} ),
	providers: providersSchema,
	preferences: preferencesSchema,
	sites: tolerantArray( CONFIG_LISTS.sites ),
	snapshots: tolerantArray( CONFIG_LISTS.snapshots ),
	remoteSites: tolerantArray( CONFIG_LISTS.remoteSites ),
	sessions: z.record( z.string(), configSessionSchema ),
	stats: statsSchema,
	desktop: desktopSchema,
	cli: cliSchema,
};

export type ConfigSectionName = keyof typeof CONFIG_SECTIONS;

export type Config = {
	[ Section in ConfigSectionName ]: z.output< ( typeof CONFIG_SECTIONS )[ Section ] >;
};

export const EMPTY_SECTIONS: { [ Section in ConfigSectionName ]: unknown } = {
	install: {},
	providers: {},
	preferences: {},
	sites: [],
	snapshots: [],
	remoteSites: [],
	sessions: {},
	stats: {},
	desktop: {},
	cli: {},
};
