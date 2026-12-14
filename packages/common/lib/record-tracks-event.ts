// Automattic Tracks event logging. Runs alongside the MC Stats system in `./bump-stat.ts` — see
// `docs/design-docs/analytics-tracks.md`. This module is the low-level, environment-agnostic builder
// and sender: it does NOT read config or opt-out state. Callers must go through the per-app wrappers
// (`apps/studio/src/lib/tracks.ts`, `apps/cli/lib/tracks.ts`), which enforce the opt-out.

import { isAutomatedRun } from './analytics-environment';
import type { SitesProviderId } from '@studio/providers';

const TRACKS_PIXEL_URL = 'https://pixel.wp.com/t.gif';

// Event names follow Tracks naming rules. Register them for documentation and integrity checks;
// validly named events can be collected and queried before registration. See the design doc.
export const TRACKS_EVENTS = {
	APP_LAUNCH: 'studio_app_launch',
	// A `wp-studio://` link that adds or opens a site, with the `ref` it was shared with.
	DEEPLINK_OPENED: 'studio_deeplink_opened',
	SITE_START: 'studio_site_start',
	SITE_CREATE: 'studio_site_created',
	SITE_CREATE_FAILED: 'studio_site_create_failed',
	BLUEPRINT_VIEWED: 'studio_blueprint_viewed',
	BLUEPRINT_USE_CASE_FILTER_CHANGED: 'studio_blueprint_use_case_filter_changed',
	BLUEPRINT_PREVIEW_IN_BROWSER: 'studio_blueprint_preview_in_browser',
	BLUEPRINT_CREATE_SITE_INTENT: 'studio_blueprint_create_site_intent',
	BLANK_SITE_SELECTED: 'studio_blank_site_selected',
	SITE_STOP: 'studio_site_stop',
	SITE_DELETE: 'studio_site_delete',
	SITE_OPEN_IN_BROWSER: 'studio_site_open_in_browser',
	SITE_OPEN_IN_EDITOR: 'studio_site_open_in_editor',
	SITE_OPEN_IN_TERMINAL: 'studio_site_open_in_terminal',
	SITE_OPEN_WP_ADMIN: 'studio_site_open_wp_admin',
	SITE_OPEN_CUSTOMIZE: 'studio_site_open_customize',
	SITE_OPEN_PHPMYADMIN: 'studio_site_open_phpmyadmin',
	SITE_OPEN_DESIGN_SYSTEM: 'studio_site_open_design_system',
	SITE_OPEN_EMAIL: 'studio_site_open_email',
	SITE_OPEN_FOLDER: 'studio_site_open_folder',
	SITE_IMPORT: 'studio_site_imported',
	SITE_EXPORT: 'studio_site_exported',
	CHECKPOINT_CREATE: 'studio_checkpoint_created',
	CHECKPOINT_RESTORE: 'studio_checkpoint_restored',
	CHECKPOINT_DELETE: 'studio_checkpoint_deleted',
	PREVIEW_SITE_CREATE: 'studio_preview_site_create',
	PREVIEW_SITE_UPDATE: 'studio_preview_site_update',
	PREVIEW_SITE_DELETE: 'studio_preview_site_delete',
	PREVIEW_SITE_DELETE_ALL: 'studio_preview_site_delete_all',
	// Opening or copying a preview's link, which the `action` prop tells apart.
	PREVIEW_SITE_OPEN: 'studio_preview_site_open',
	PANEL_OPENED: 'studio_panel_opened',
	WORKSPACE_LAYOUT_CHANGED: 'studio_workspace_layout_changed',
	RESPONSIVE_PREVIEW_CHANGED: 'studio_responsive_preview_changed',
	SETTING_TELEMETRY_CHANGE: 'studio_setting_telemetry_change',
	SETTING_APPEARANCE_CHANGE: 'studio_setting_appearance_change',
	SETTING_LANGUAGE_CHANGE: 'studio_setting_language_change',
	SETTING_CODE_EDITOR_CHANGE: 'studio_setting_code_editor_change',
	SETTING_TERMINAL_CHANGE: 'studio_setting_terminal_change',
	SETTING_DEFAULT_DIRECTORY_CHANGE: 'studio_setting_default_directory_change',
	SETTING_QUIT_ACTION_CHANGE: 'studio_setting_quit_action_change',
	SETTING_CLI_CHANGE: 'studio_setting_cli_change',
	SETTING_INSTRUCTIONS_CHANGE: 'studio_setting_instructions_change',
	SETTING_AI_PROVIDER_CHANGE: 'studio_setting_ai_provider_change',
	CODE_MESSAGE_SENT: 'studio_code_message_sent',
	CODE_TURN_COMPLETED: 'studio_code_turn_completed',
	CODE_SESSION_CREATED: 'studio_code_session_created',
	ANNOTATION_SUBMITTED: 'studio_annotation_submitted',
	CODE_DESIGN_OPTION_PROPOSED: 'studio_code_design_option_proposed',
	CODE_DESIGN_OPTION_PICKED: 'studio_code_design_option_picked',
	MCP_SESSION_START: 'studio_mcp_session_start',
	TOUR_STEP_VIEWED: 'studio_walkthrough_step_viewed',
	TOUR_ACTION: 'studio_walkthrough_action',
	ONBOARDING_COMPLETE: 'studio_onboarding_complete',
	WPCOM_AUTH: 'studio_wpcom_auth',
	ACCOUNT_PROMPT_VIEWED: 'studio_account_prompt_viewed',
	WPCOM_AUTH_STARTED: 'studio_wpcom_auth_started',
	WPCOM_AUTH_CANCELLED: 'studio_wpcom_auth_cancelled',
	WPCOM_AUTH_LAUNCH_FAILED: 'studio_wpcom_auth_launch_failed',
	ONBOARDING_VIEWED: 'studio_onboarding_viewed',
	ACCOUNT_JOURNEY_COMPLETED: 'studio_account_journey_completed',
	INVITE_DIALOG_OPENED: 'studio_invite_dialog_opened',
	// Copying the invite link or opening a share target, which the `method` prop tells apart.
	INVITE_LINK_SHARED: 'studio_invite_link_shared',
	SYNC_PULL: 'studio_sync_pull',
	SYNC_PUSH: 'studio_sync_push',
	SYNC_CONNECT: 'studio_sync_connect',
	SYNC_HOSTING_CONFIRM_SHOWN: 'studio_sync_hosting_confirm_shown',
	SYNC_HOSTING_STARTED: 'studio_sync_hosting_started',
	SYNC_HOSTING_COMPLETED: 'studio_sync_hosting_completed',
	SYNC_HOSTING_FAILED: 'studio_sync_hosting_failed',
	SYNC_DISCONNECT: 'studio_sync_disconnect',
	SYNC_CREATE_SITE: 'studio_sync_create_site',
	SYNC_PUBLISH_SITE: 'studio_sync_publish_site',
	DOMAIN_SEARCH: 'studio_domain_search',
	DOMAIN_CHECKOUT: 'studio_domain_checkout',
	DOMAIN_CHANGE: 'studio_domain_change',
} as const;

export type TracksEventName = ( typeof TRACKS_EVENTS )[ keyof typeof TRACKS_EVENTS ];

const TRACKS_EVENT_NAMES = new Set< string >( Object.values( TRACKS_EVENTS ) );

// Runtime check that a value is a known event name. Use at trust boundaries (e.g. the renderer IPC
// handler) where the compile-time `TracksEventName` type isn't enforced.
export function isTracksEventName( value: unknown ): value is TracksEventName {
	return typeof value === 'string' && TRACKS_EVENT_NAMES.has( value );
}

// `_ut=anon` with the anonymous install UUID, or `_ut=wpcom:user_id` with the WordPress.com user id.
// Resolved by `identifyTracksEvent()` in `./install.ts`; nothing else about the account is attached.
export interface TracksIdentity {
	type: 'anon' | 'wpcom:user_id';
	id: string;
}

export type TracksProps = Record< string, string | number | boolean | undefined >;

// Which application an event came from: the Electron app, the browser UI served by `studio ui` on
// the user's own computer, the UI served by `studio serve` on a Studio Cloud machine, a bare
// terminal invocation, or an agent app running `studio mcp`. Orthogonal to `ui_version`, which
// is the renderer chrome. See `docs/design-docs/analytics-tracks.md`.
export const TRACKS_CHANNELS = [
	'studio-ui',
	'studio-cli',
	'studio-browser',
	'studio-cloud',
	'studio-mcp',
] as const;
export type TracksChannel = ( typeof TRACKS_CHANNELS )[ number ];
export type TracksUiVersion = 'v1' | 'v2';

export function isTracksChannel( value: unknown ): value is TracksChannel {
	return TRACKS_CHANNELS.includes( value as TracksChannel );
}

// The path a site came into existence through, for `studio_site_created`. `blueprint` and
// `static_site_import` are inferred by the CLI from a blueprint arg and a `--from` source
// respectively (a `--from` create becomes a blueprint internally, so the inference must win over any
// `--flow-type` hint); the other non-`new` values are threaded down from the caller (import/sync from
// a renderer, duplicate from the desktop Main `copySite` handler, ai from the create-site form when
// the user describes the site).
export type TracksSiteCreateFlowType =
	| 'new'
	| 'blueprint'
	| 'import'
	| 'sync'
	| 'duplicate'
	| 'ai'
	| 'static_site_import';

// Sent as `source` on `studio_site_created`, only when `flow_type` is `static_site_import`: which
// kind of `--from` source the create imported. A fixed list by design — the URL or path itself is
// never sent.
export type TracksSiteCreateSource = 'url' | 'capture' | 'directory';

// Where a site "open" action rendered the site content, sent as `browser` on the site-content open
// events (open_in_browser/wp_admin/customize/phpmyadmin). Studio Classic (v1) always opens the OS
// browser (`external`); the agentic UI (v2) can open its in-app preview panel (`internal`).
export type TracksBrowserTarget = 'external' | 'internal';

export type TracksResponsivePreviewAction = 'preset_change' | 'manual_resize';
export type TracksResponsivePreviewCategory = 'phone' | 'tablet' | 'desktop' | 'custom';
export type TracksPreviewSizeBucket = 'under_600' | '600_to_1023' | '1024_to_1439' | '1440_plus';

export type TracksResponsivePreviewProps = {
	action: TracksResponsivePreviewAction;
	preset_category: TracksResponsivePreviewCategory;
	width_bucket: TracksPreviewSizeBucket;
	height_bucket: TracksPreviewSizeBucket;
};

// The affordance a `studio_site_open_customize` event was launched from, sent as `entry_point`. Block
// themes expose the site editor and its sub-views plus the media library; classic themes expose the
// Customizer and (theme-dependent) Menus/Widgets screens.
export type TracksCustomizeEntryPoint =
	| 'editor'
	| 'editor_styles'
	| 'editor_patterns'
	| 'editor_navigation'
	| 'editor_templates'
	| 'editor_pages'
	| 'media_library'
	| 'customizer'
	| 'menus'
	| 'widgets';

// Studio Code event vocabulary, using the data team's shared AI-event property names.
export interface TracksAiIdentity {
	ai_session_id: string;
	agent_name: string;
	client: TracksAiClient;
}

// Which AI product the event came from: Studio Code, or an agent app using Studio through
// `studio mcp`; `channel` still records the surface.
export type TracksAiClient = 'studio-code' | 'studio-mcp';

// Sent as `length_bucket`; bucketed because the instructions text is never sent.
export type TracksInstructionsLengthBucket = 'empty' | 'short' | 'medium' | 'long';

export function getInstructionsLengthBucket( content: string ): TracksInstructionsLengthBucket {
	const length = content.trim().length;
	if ( length === 0 ) {
		return 'empty';
	}
	if ( length <= 200 ) {
		return 'short';
	}
	return length <= 1000 ? 'medium' : 'long';
}

// Current UI: site selection (`assistant`) and site settings (`settings`). Other
// values remain for historical agentic route navigation and Classic tabs.
export type TracksPanel =
	| 'overview'
	| 'settings'
	| 'debugging'
	| 'assistant'
	| 'sync'
	| 'import-export'
	| 'previews';

// Where a WordPress.com login was started from, sent as `source` on `studio_wpcom_auth`. The value is
// captured at initiation (the renderer affordance the user clicked) and carried to the deep-link result;
// `unknown` covers the cases where that link is broken — an app restart mid-flow, a cold-start deep link,
// or a context that outlived its TTL. `cli` is the standalone `studio auth login` flow.
export type TracksAuthSource =
	| 'onboarding'
	| 'sync_tab'
	| 'previews_tab'
	| 'assistant_tab'
	| 'overview_tab'
	| 'settings'
	| 'top_bar'
	| 'site_header'
	| 'add_site'
	| 'cli'
	| 'mcp'
	| 'unknown';

// Which route the user chose: signup or login. This does not prove account creation.
// Absent on CLI events, which have no signup path.
export type TracksAuthAccountType = 'new' | 'existing';

// Coarse, low-cardinality auth failure classification. The raw error is never sent — it can embed the
// OAuth URL and the user's email. `access_denied` is the user declining on WordPress.com; the other two
// are the token-exchange and profile-fetch steps failing.
export type TracksAuthFailureReason =
	| 'access_denied'
	| 'token_error'
	| 'profile_fetch_failed'
	| 'unknown';

// Which kind of live site a sync exchanged data with, sent as `sync_type` on the push/pull events:
// the provider, or `pressable` for a WordPress.com site Pressable hosts (the persisted
// `isPressable` flag). `unknown` is the connected site being unavailable at emit time (a deep-link
// connection whose site lookup missed, so the hosting kind was never known).
export type TracksSyncType = SitesProviderId | 'pressable' | 'unknown';

// Coarse, low-cardinality sync failure classification, sent as `failure_reason` when `success` is
// false. The raw error is never sent — it can embed site names, URLs, and filesystem paths. Buckets
// name the step that broke: the local export/import Studio runs, the upload, the backup and import
// WordPress.com runs remotely, or a transport/environment problem. Cancels are not a value here —
// a cancelled sync emits no event at all.
export type TracksSyncFailureReason =
	| 'size_limit'
	| 'sql_import'
	| 'timeout'
	| 'remote_backup'
	| 'remote_import'
	| 'upload'
	| 'network'
	| 'payload_too_large'
	| 'auth'
	| 'not_found'
	| 'local_import'
	| 'local_export'
	| 'disk_full'
	| 'storage_write'
	| 'site_fetch'
	| 'unknown';

// Builds the Tracks pixel URL. Isolated so a param-name correction is a one-file change. These are
// the reserved Tracks pixel params: `_en` event name, `_ut`/`_ui` identity, `_ts` timestamp (ms).
// Every event prop is coerced to a string (Tracks stores all values as strings) and appended as its
// own query param; `undefined` props are dropped. Origin/context lives in the `channel` event prop,
// not a reserved param.
export function __buildTracksPixelUrl(
	eventName: TracksEventName,
	identity: TracksIdentity,
	props: TracksProps,
	timestampMs: number = Date.now()
): string {
	const url = new URL( TRACKS_PIXEL_URL );
	const params = url.searchParams;

	params.set( '_en', eventName );
	params.set( '_ut', identity.type );
	params.set( '_ui', identity.id );
	params.set( '_ts', String( timestampMs ) );

	for ( const [ key, value ] of Object.entries( props ) ) {
		if ( value !== undefined ) {
			params.set( key, String( value ) );
		}
	}

	return url.toString();
}

function omitUndefined( props: TracksProps ): TracksProps {
	return Object.fromEntries(
		Object.entries( props ).filter( ( [ , value ] ) => value !== undefined )
	);
}

// Returns true if we attempted to record the event. Fire-and-forget, no-ops in dev and in test, CI
// and E2E runs (`isAutomatedRun`), like `__bumpStat`. The timeout prevents an unreachable endpoint
// from keeping short-lived CLI processes alive after their command has completed.
export function __recordTracksEvent(
	eventName: TracksEventName,
	identity: TracksIdentity,
	props: TracksProps
): boolean {
	const url = __buildTracksPixelUrl( eventName, identity, props );

	if ( process.env.STUDIO_DEBUG_TRACKS ) {
		console.error( `Tracks event URL: ${ url }` );
	}

	if ( isAutomatedRun() || process.env.NODE_ENV === 'development' ) {
		// Log what would actually be sent: the builder drops `undefined` props, so printing the raw
		// object would show optional props as `undefined` and imply they were part of the request.
		// Diagnostics go to stderr: a CLI command's stdout is its output, which callers parse.
		console.error( `Would have recorded Tracks event: ${ eventName }`, omitUndefined( props ) );
		return false;
	}

	// Fire and forget GET request (pixel).
	fetch( url, { method: 'GET', signal: AbortSignal.timeout( 5_000 ) } ).catch( () => {
		// A failed request typically indicates a network issue, which we don't need to report
	} );

	return true;
}
