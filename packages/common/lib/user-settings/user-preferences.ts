import { pinnedModelChangeSchema, applyPinnedModelChange } from './pinned-models';
import fs from 'node:fs/promises';
import {
	getAiModels,
	THINKING_LEVELS,
	type ThinkingLevel,
	SITES_PROVIDER_IDS,
	type SitesProviderId,
} from '@studio/providers';
import { z } from 'zod';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { readExperimentalFeatures } from '@studio/common/lib/experimental-features';
import {
	EXPERIMENTAL_FEATURE_IDS,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';
import { isSupportedLocale } from '@studio/common/lib/locale';
import { updateConfigAndMuPluginSettings } from '@studio/common/lib/mu-plugin-settings';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getSpeechModel, isVoiceInputEnabled } from '@studio/common/lib/voice-input';
import { SPEECH_MODEL_IDS, type SpeechModelId } from '@studio/common/lib/voice-input-format';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { SUPPORTED_EDITORS } from '@studio/common/lib/user-settings/editor';
import {
	DEFAULT_COLOR_SCHEME,
	DEFAULT_HIDE_FRONTEND_ADMIN_BAR,
	DEFAULT_PREVIEW_TOOLBAR,
	PREVIEW_TOOLBAR_ACTIONS,
	getColorTint,
	getDefaultSidebarChatSort,
	SIDEBAR_PINNED_SORTS,
	SIDEBAR_SITE_SORTS,
	SIDEBAR_CHAT_SORTS,
	INTERFACE_PREFERENCE_DEFAULTS,
	BOT_STEP_MODES,
	DEFAULT_BOT_STEP_MODE,
	type BotStepMode,
	QUIT_SITES_BEHAVIORS,
	SUPPORTED_COLOR_SCHEMES,
	type ColorScheme,
	type ColorTint,
	type PreviewToolbarAction,
	type QuitSitesBehavior,
	type SidebarPinnedSort,
	type SidebarSiteSort,
	type SidebarChatSort,
} from '@studio/common/lib/user-settings/preferences';
import { DEFAULT_TERMINAL, SUPPORTED_TERMINALS } from '@studio/common/lib/user-settings/terminal';
import { SUPPORTED_BROWSERS, type SupportedBrowser } from './browser';
import {
	applySidebarChatOrder,
	applySidebarSectionChange,
	applySidebarSiteNameChange,
	sidebarSiteNameChangeSchema,
	applySidebarSiteOrder,
	applyWorkspaceSiteOrder,
	sidebarSectionChangeSchema,
	sidebarSectionsSchema,
	withSidebarSectionSorts,
	type SidebarSection,
} from './sidebar-sections';
import type { TracksEventName, TracksProps } from '@studio/common/lib/record-tracks-event';
import type { SupportedEditor } from '@studio/common/lib/user-settings/editor';
import type { SupportedTerminal } from '@studio/common/lib/user-settings/terminal';

/**
 * The user's preferences, read and written by both Studio apps, in the config file's
 * `preferences` section. Each is parsed on its own, falling back to its default.
 */

export interface UserPreferences extends ColorTint {
	// `null` is the default: the first installed editor, the system terminal.
	editor: SupportedEditor | null;
	browser: SupportedBrowser | null;
	terminal: SupportedTerminal | null;
	colorScheme: ColorScheme;
	quitSitesBehavior?: QuitSitesBehavior;
	locale: string | undefined;
	analyticsEnabled: boolean;
	defaultSiteDirectory: string;
	defaultHostingProvider: SitesProviderId | null;
	// Ordered provider:model keys shown in the composer's Favorites group.
	pinnedModels?: string[];
	pinnedModelEfforts?: Record< string, ThinkingLevel >;
	// The sidebar's Pinned group, in order, as site and chat keys.
	sidebarPins: string[];
	sidebarSections: SidebarSection[];
	sidebarGroupOrder: string[];
	sidebarPinnedSort: SidebarPinnedSort;
	sidebarSiteSort: SidebarSiteSort;
	sidebarSiteOrder?: string[];
	sidebarChatSort: SidebarChatSort;
	sidebarSiteNames?: Record< string, string >;
	// Each site's chats in the order the user dragged them into, by site id.
	sidebarChatOrder: Record< string, string[] >;
	// The pinned browser shortcuts, in toolbar order.
	previewToolbar: PreviewToolbarAction[];
	showRecentChats: boolean;
	confirmChatArchive: boolean;
	botStepMode: BotStepMode;
	// Opening a site's chats in the sidebar folds the others.
	autoCollapseSites: boolean;
	// Start a stopped local site when a chat message is sent to it.
	autoStartSiteOnChat: boolean;
	openChatOnSiteStart: boolean;
	hideFrontendAdminBar: boolean;
	followUpBehavior: 'queue' | 'steer';
	batchAnnotations: boolean;
	// Offer a next message in the composer once a reply ends.
	promptSuggestions: boolean;
	// Multiplayer mode, an experimental feature. Read-only.
	multiplayer: boolean;
	// Voice input, an experimental feature that also needs a speech engine for this computer. Read-only.
	voiceInput: boolean;
	// The microphone voice input records, by name: its id differs in each browser. `null` is the
	// system's default.
	microphone: string | null;
	// The speech model voice input uses.
	speechModel: SpeechModelId;
	// The experimental features offered in Settings, and whether each is on.
	experimentalFeatures: Partial< Record< ExperimentalFeatureId, boolean > >;
	// Studio Code acts without asking for confirmation, unless an action could do
	// grave harm beyond a site. Off is Ask, the default.
	agentAutoMode: boolean;
	// Checkpoints saved before each prompt, pull and import.
	checkpointsEnabled: boolean;
}

// Passed in, so this stays a pure reader over the config files.
export interface UserPreferencesContext {
	// Where new sites go unless the user picked another directory.
	sitesRoot: string;
}

export interface UserPreferencesWriteContext {
	sitesRoot: string;
	recordTracksEvent?: ( event: TracksEventName, props: TracksProps ) => Promise< void >;
}

const editorSchema = z.enum( SUPPORTED_EDITORS );
const terminalWithDefault = z.enum( SUPPORTED_TERMINALS ).catch( DEFAULT_TERMINAL );
const optionalEditor = editorSchema.nullable().catch( null );
const optionalTerminal = z.enum( SUPPORTED_TERMINALS ).nullable().catch( null );
const colorSchemeWithDefault = z.enum( SUPPORTED_COLOR_SCHEMES ).catch( DEFAULT_COLOR_SCHEME );
const optionalQuitSitesBehavior = z.enum( QUIT_SITES_BEHAVIORS ).optional().catch( undefined );
const nonEmptyString = z.string().nonempty();
const previewToolbarSchema = z
	.array( z.enum( PREVIEW_TOOLBAR_ACTIONS ) )
	.transform( ( actions ) => [ ...new Set( actions ) ] );
const sidebarPinsSchema = z.array( z.string() );
const sidebarSiteNamesSchema = z.record( z.string(), z.string() );
const sidebarChatOrderSchema = z.record( z.string(), z.array( z.string() ) );
const sidebarSiteSortSchema = z.enum( SIDEBAR_SITE_SORTS ).catch( 'manual' );

// `null` clears a preference back to its default; JSON drops `undefined` keys,
// so a clear can't travel as one.
const pinnedModelEffortsSchema = z.record( z.string(), z.enum( THINKING_LEVELS ) );

export const userPreferencesPatchSchema = z.object( {
	editor: editorSchema.nullish(),
	browser: z.enum( SUPPORTED_BROWSERS ).nullish(),
	terminal: z.enum( SUPPORTED_TERMINALS ).nullish(),
	colorScheme: z.enum( SUPPORTED_COLOR_SCHEMES ).nullish(),
	quitSitesBehavior: z.enum( QUIT_SITES_BEHAVIORS ).nullish(),
	// Rejected at the route rather than dropped after a 204.
	locale: z.string().refine( isSupportedLocale ).nullish(),
	analyticsEnabled: z.boolean().nullish(),
	defaultSiteDirectory: z.string().nullish(),
	defaultHostingProvider: z.enum( SITES_PROVIDER_IDS ).nullish(),
	pinnedEffortChange: z
		.object( { key: z.string(), level: z.enum( THINKING_LEVELS ).nullable() } )
		.optional(),
	pinnedModelChange: pinnedModelChangeSchema.optional(),
	sidebarPins: sidebarPinsSchema.nullish(),
	sidebarPinToAdd: z.string().min( 1 ).optional(),
	previewToolbar: previewToolbarSchema.nullish(),
	sidebarSectionChange: sidebarSectionChangeSchema.optional(),
	sidebarGroupOrder: z.array( z.string() ).optional(),
	sidebarPinnedSort: z.enum( SIDEBAR_PINNED_SORTS ).nullish(),
	sidebarSiteSort: z.enum( SIDEBAR_SITE_SORTS ).nullish(),
	sidebarChatSort: z.enum( SIDEBAR_CHAT_SORTS ).nullish(),
	sidebarSiteNameChange: sidebarSiteNameChangeSchema.optional(),
	sidebarChatOrder: sidebarChatOrderSchema.nullish(),
	showRecentChats: z.boolean().nullish(),
	confirmChatArchive: z.boolean().nullish(),
	botStepMode: z.enum( BOT_STEP_MODES ).nullish(),
	autoCollapseSites: z.boolean().nullish(),
	autoStartSiteOnChat: z.boolean().nullish(),
	openChatOnSiteStart: z.boolean().nullish(),
	hideFrontendAdminBar: z.boolean().nullish(),
	followUpBehavior: z.enum( [ 'queue', 'steer' ] ).nullish(),
	batchAnnotations: z.boolean().nullish(),
	promptSuggestions: z.boolean().nullish(),
	experimentalFeatureChange: z
		.object( { id: z.enum( EXPERIMENTAL_FEATURE_IDS ), enabled: z.boolean() } )
		.optional(),
	microphone: z.string().min( 1 ).nullish(),
	speechModel: z.enum( SPEECH_MODEL_IDS ).nullish(),
	agentAutoMode: z.boolean().nullish(),
	checkpointsEnabled: z.boolean().nullish(),
	accentColor: z
		.string()
		.regex( /^#[0-9a-f]{6}$/i )
		.transform( ( color ) => color.toLowerCase() )
		.nullish(),
	tintIntensity: z.number().min( 0 ).max( 100 ).nullish(),
	contrast: z.number().min( 0 ).max( 100 ).nullish(),
	// Where the change was made (the analytics toggle also appears during onboarding); not stored.
	surface: z.enum( [ 'onboarding', 'settings' ] ).optional(),
} );

export type UserPreferencesPatch = z.infer< typeof userPreferencesPatchSchema >;

const sidebarSiteOrderSchema = z.array( z.string() ).optional().catch( undefined );

// Patch key -> stored field.
const STORED_KEYS = [
	[ 'editor', 'preferredEditor' ],
	[ 'browser', 'preferredBrowser' ],
	[ 'terminal', 'preferredTerminal' ],
	[ 'colorScheme', 'colorScheme' ],
	[ 'quitSitesBehavior', 'quitSitesBehavior' ],
	[ 'defaultSiteDirectory', 'defaultSiteDirectory' ],
	[ 'defaultHostingProvider', 'defaultHostingProvider' ],
	[ 'sidebarPins', 'sidebarPins' ],
	[ 'previewToolbar', 'previewToolbar' ],
	[ 'sidebarPinnedSort', 'sidebarPinnedSort' ],
	[ 'sidebarGroupOrder', 'sidebarGroupOrder' ],
	[ 'sidebarSiteSort', 'sidebarSiteSort' ],
	[ 'sidebarChatSort', 'sidebarChatSort' ],
	[ 'sidebarChatOrder', 'sidebarChatOrder' ],
	[ 'showRecentChats', 'showRecentChats' ],
	[ 'confirmChatArchive', 'confirmChatArchive' ],
	[ 'botStepMode', 'botStepMode' ],
	[ 'autoCollapseSites', 'autoCollapseSites' ],
	[ 'autoStartSiteOnChat', 'autoStartSiteOnChat' ],
	[ 'openChatOnSiteStart', 'openChatOnSiteStart' ],
	[ 'hideFrontendAdminBar', 'hideFrontendAdminBar' ],
	[ 'followUpBehavior', 'followUpBehavior' ],
	[ 'batchAnnotations', 'batchAnnotations' ],
	[ 'promptSuggestions', 'promptSuggestions' ],
	[ 'microphone', 'microphone' ],
	[ 'speechModel', 'speechModel' ],
	[ 'agentAutoMode', 'agentAutoMode' ],
	[ 'checkpointsEnabled', 'checkpointsEnabled' ],
	[ 'accentColor', 'accentColor' ],
	[ 'tintIntensity', 'tintIntensity' ],
	[ 'contrast', 'contrast' ],
	[ 'locale', 'locale' ],
] as const satisfies readonly ( readonly [ keyof UserPreferencesPatch, string ] )[];

type Preferences = Record< string, unknown >;

function readPinnedModels( config: Preferences ): string[] {
	return z
		.array( z.string() )
		.default( () => getAiModels( 'wpcom' ).map( ( { id } ) => 'wpcom:' + id ) )
		.catch( [] )
		.parse( config.pinnedModels ?? config.favoriteModels );
}

function getDefaultSiteDirectory( config: Preferences, sitesRoot: string ): string {
	return nonEmptyString.safeParse( config.defaultSiteDirectory ).data ?? sitesRoot;
}

// Where new and duplicated sites go: the user's preference, else the sites root.
export async function readDefaultSiteDirectory( sitesRoot: string ): Promise< string > {
	return getDefaultSiteDirectory( ( await readConfig() ).preferences, sitesRoot );
}

/** The thinking level set for one of the user's favorite models in settings, if any. */
export async function readPinnedModelEffort(
	provider: string,
	model: string
): Promise< ThinkingLevel | undefined > {
	const { preferences } = await readConfig();
	const key = provider + ':' + model;
	return readPinnedModels( preferences ).includes( key )
		? pinnedModelEffortsSchema.catch( {} ).parse( preferences.pinnedModelEfforts )[ key ]
		: undefined;
}

export async function readUserPreferences( {
	sitesRoot,
}: UserPreferencesContext ): Promise< UserPreferences > {
	const config: Preferences = ( await readConfig() ).preferences;
	const {
		autoStartSiteOnChat,
		openChatOnSiteStart,
		batchAnnotations,
		promptSuggestions,
		showRecentChats,
		autoCollapseSites,
	} = INTERFACE_PREFERENCE_DEFAULTS;

	const sidebarChatOrder = sidebarChatOrderSchema.catch( {} ).parse( config.sidebarChatOrder );
	const sidebarSiteSort = sidebarSiteSortSchema.parse( config.sidebarSiteSort );
	const sidebarChatSort = z
		.enum( SIDEBAR_CHAT_SORTS )
		.catch( getDefaultSidebarChatSort( sidebarChatOrder ) )
		.parse( config.sidebarChatSort );
	return {
		editor: optionalEditor.parse( config.preferredEditor ?? null ),
		browser: z
			.enum( SUPPORTED_BROWSERS )
			.nullable()
			.catch( null )
			.parse( config.preferredBrowser ?? null ),
		terminal: optionalTerminal.parse( config.preferredTerminal ?? null ),
		colorScheme: colorSchemeWithDefault.parse( config.colorScheme ),
		quitSitesBehavior: optionalQuitSitesBehavior.parse( config.quitSitesBehavior ),
		locale: typeof config.locale === 'string' ? config.locale : undefined,
		analyticsEnabled: config.analyticsOptOut !== true,
		defaultSiteDirectory: getDefaultSiteDirectory( config, sitesRoot ),
		defaultHostingProvider: z
			.enum( SITES_PROVIDER_IDS )
			.nullable()
			.catch( null )
			.parse( config.defaultHostingProvider ),
		pinnedModelEfforts: pinnedModelEffortsSchema.catch( {} ).parse( config.pinnedModelEfforts ),
		pinnedModels: readPinnedModels( config ),
		sidebarPins: sidebarPinsSchema.catch( [] ).parse( config.sidebarPins ),
		previewToolbar: previewToolbarSchema
			.catch( [ ...DEFAULT_PREVIEW_TOOLBAR ] )
			.parse( config.previewToolbar ),
		sidebarGroupOrder: z.array( z.string() ).catch( [] ).parse( config.sidebarGroupOrder ),
		sidebarSections: withSidebarSectionSorts(
			sidebarSectionsSchema.catch( [] ).parse( config.sidebarSections ),
			sidebarSiteSort,
			sidebarChatSort
		),
		sidebarSiteNames: sidebarSiteNamesSchema
			.optional()
			.catch( undefined )
			.parse( config.sidebarSiteNames ),
		sidebarChatOrder,
		sidebarPinnedSort: z
			.enum( SIDEBAR_PINNED_SORTS )
			.catch( 'type' )
			.parse( config.sidebarPinnedSort ),
		sidebarSiteSort,
		sidebarSiteOrder: sidebarSiteOrderSchema.parse( config.sidebarSiteOrder ),
		sidebarChatSort,
		showRecentChats: z.boolean().catch( showRecentChats ).parse( config.showRecentChats ),
		confirmChatArchive: config.confirmChatArchive !== false,
		botStepMode: z
			.enum( BOT_STEP_MODES )
			.catch( DEFAULT_BOT_STEP_MODE )
			.parse( config.botStepMode ),
		autoCollapseSites: z.boolean().catch( autoCollapseSites ).parse( config.autoCollapseSites ),
		autoStartSiteOnChat: z
			.boolean()
			.catch( autoStartSiteOnChat )
			.parse( config.autoStartSiteOnChat ),
		openChatOnSiteStart: z
			.boolean()
			.catch( openChatOnSiteStart )
			.parse( config.openChatOnSiteStart ),
		batchAnnotations: z.boolean().catch( batchAnnotations ).parse( config.batchAnnotations ),
		promptSuggestions: z.boolean().catch( promptSuggestions ).parse( config.promptSuggestions ),
		multiplayer: isMultiplayerEnabled(),
		voiceInput: isVoiceInputEnabled(),
		microphone: nonEmptyString.safeParse( config.microphone ).data ?? null,
		speechModel: getSpeechModel(),
		experimentalFeatures: await readExperimentalFeatures(),
		followUpBehavior: config.followUpBehavior === 'steer' ? 'steer' : 'queue',
		agentAutoMode: config.agentAutoMode === true,
		hideFrontendAdminBar: z
			.boolean()
			.catch( DEFAULT_HIDE_FRONTEND_ADMIN_BAR )
			.parse( config.hideFrontendAdminBar ),
		checkpointsEnabled: config.checkpointsEnabled !== false,
		...getColorTint( config ),
	};
}

// Drops a deleted site from the sidebar's pins and chat order.
export function forgetSiteInSidebar( preferences: Preferences, siteId: string ): void {
	const pins = sidebarPinsSchema.catch( [] ).parse( preferences.sidebarPins );
	if ( pins.includes( `site:${ siteId }` ) ) {
		preferences.sidebarPins = pins.filter( ( pin ) => pin !== `site:${ siteId }` );
	}
	const sections = sidebarSectionsSchema.safeParse( preferences.sidebarSections ).data;
	if ( sections?.some( ( section ) => section.siteIds.includes( siteId ) ) ) {
		preferences.sidebarSections = sections.map( ( section ) => ( {
			...section,
			siteIds: section.siteIds.filter( ( id ) => id !== siteId ),
		} ) );
	}
	const chatOrder = sidebarChatOrderSchema.catch( {} ).parse( preferences.sidebarChatOrder );
	if ( siteId in chatOrder ) {
		delete chatOrder[ siteId ];
		preferences.sidebarChatOrder = chatOrder;
	}
}

export async function readPreferredTerminal(): Promise< SupportedTerminal > {
	return terminalWithDefault.parse( ( await readConfig() ).preferences.preferredTerminal );
}

export async function readQuitSitesBehavior(): Promise< QuitSitesBehavior | undefined > {
	return optionalQuitSitesBehavior.parse( ( await readConfig() ).preferences.quitSitesBehavior );
}

export async function writeQuitSitesBehavior( behavior: QuitSitesBehavior ): Promise< void > {
	await updateConfig( ( { preferences } ) => {
		preferences.quitSitesBehavior = behavior;
	} );
}

/** Whether a run suggests the user's next message once its reply ends. */
export async function readPromptSuggestions(): Promise< boolean > {
	return ( await readConfig() ).preferences.promptSuggestions !== false;
}

export async function readAgentAutoMode( sessionId?: string ): Promise< boolean > {
	const { preferences, sessions } = await readConfig();
	return (
		( sessionId ? sessions[ sessionId ]?.skipConfirmations : undefined ) ??
		preferences.agentAutoMode === true
	);
}

async function ensureWritableDirectory( directory: string ): Promise< void > {
	if ( ! ( await fs.stat( directory ) ).isDirectory() ) {
		throw new Error( 'Selected path is not a directory.' );
	}
	await fs.access( directory, fs.constants.W_OK );
}

// One event per preference the patch changes; never the directory path itself.
async function getChangeEvents(
	patch: UserPreferencesPatch,
	sitesRoot: string
): Promise< Array< [ TracksEventName, TracksProps ] > > {
	const surface = patch.surface ?? 'settings';
	const config: Preferences = ( await readConfig() ).preferences;
	const events: Array< [ TracksEventName, TracksProps ] > = [];
	const { colorScheme, locale, editor, terminal, defaultSiteDirectory, quitSitesBehavior } = patch;

	if ( colorScheme && colorScheme !== colorSchemeWithDefault.parse( config.colorScheme ) ) {
		events.push( [ TRACKS_EVENTS.SETTING_APPEARANCE_CHANGE, { mode: colorScheme, surface } ] );
	}
	if ( locale && locale !== config.locale ) {
		events.push( [ TRACKS_EVENTS.SETTING_LANGUAGE_CHANGE, { locale, surface } ] );
	}
	if ( editor && editor !== config.preferredEditor ) {
		events.push( [ TRACKS_EVENTS.SETTING_CODE_EDITOR_CHANGE, { editor, surface } ] );
	}
	if ( terminal && terminal !== terminalWithDefault.parse( config.preferredTerminal ) ) {
		events.push( [ TRACKS_EVENTS.SETTING_TERMINAL_CHANGE, { terminal, surface } ] );
	}
	if (
		defaultSiteDirectory &&
		defaultSiteDirectory !== getDefaultSiteDirectory( config, sitesRoot )
	) {
		events.push( [
			TRACKS_EVENTS.SETTING_DEFAULT_DIRECTORY_CHANGE,
			{ is_default: defaultSiteDirectory === sitesRoot, surface },
		] );
	}
	if ( quitSitesBehavior && quitSitesBehavior !== config.quitSitesBehavior ) {
		events.push( [
			TRACKS_EVENTS.SETTING_QUIT_ACTION_CHANGE,
			{ behavior: quitSitesBehavior, surface },
		] );
	}
	if ( typeof patch.analyticsEnabled === 'boolean' ) {
		events.push( [
			TRACKS_EVENTS.SETTING_TELEMETRY_CHANGE,
			{ status: patch.analyticsEnabled ? 'on' : 'off', surface },
		] );
	}
	return events;
}

export async function writeUserPreferences(
	patch: UserPreferencesPatch,
	context: UserPreferencesWriteContext
): Promise< void > {
	if ( patch.defaultSiteDirectory ) {
		await ensureWritableDirectory( patch.defaultSiteDirectory );
	}
	const { recordTracksEvent } = context;
	const events = recordTracksEvent ? await getChangeEvents( patch, context.sitesRoot ) : [];
	// Tracks drops events while analytics is off, so they go out before opting out and after opting in.
	const record = () =>
		Promise.all( events.map( ( [ event, props ] ) => recordTracksEvent?.( event, props ) ) );
	if ( patch.analyticsEnabled === false ) {
		await record();
	}

	const entries = STORED_KEYS.filter( ( [ key ] ) => key in patch );
	const update = 'hideFrontendAdminBar' in patch ? updateConfigAndMuPluginSettings : updateConfig;
	await update( ( { preferences, sites } ) => {
		const stored: Preferences = preferences;
		const change = patch.sidebarSectionChange;
		if (
			Array.isArray( stored.sidebarSections ) &&
			( 'sidebarSiteSort' in patch ||
				'sidebarChatSort' in patch ||
				change?.type === 'reorderSite' ||
				change?.type === 'reorderChats' )
		) {
			// Capture inherited sorts before the Sites defaults can change.
			const chatOrder = sidebarChatOrderSchema.catch( {} ).parse( stored.sidebarChatOrder );
			stored.sidebarSections = withSidebarSectionSorts(
				sidebarSectionsSchema.catch( [] ).parse( stored.sidebarSections ),
				sidebarSiteSortSchema.parse( stored.sidebarSiteSort ),
				z
					.enum( SIDEBAR_CHAT_SORTS )
					.catch( getDefaultSidebarChatSort( chatOrder ) )
					.parse( stored.sidebarChatSort )
			);
		}
		for ( const [ patchKey, storedKey ] of entries ) {
			const value = patch[ patchKey ];
			if ( value === null || value === undefined ) {
				delete stored[ storedKey ];
			} else {
				stored[ storedKey ] = value;
			}
		}
		if ( patch.pinnedModelChange ) {
			stored.pinnedModels = applyPinnedModelChange(
				readPinnedModels( stored ),
				patch.pinnedModelChange
			);
			delete stored.favoriteModels;
		}
		if ( patch.pinnedEffortChange ) {
			const efforts = pinnedModelEffortsSchema.catch( {} ).parse( stored.pinnedModelEfforts );
			const { key, level } = patch.pinnedEffortChange;
			if ( level ) efforts[ key ] = level;
			else delete efforts[ key ];
			stored.pinnedModelEfforts = efforts;
		}
		if ( patch.experimentalFeatureChange ) {
			const { id, enabled } = patch.experimentalFeatureChange;
			preferences.experimentalFeatures = { ...preferences.experimentalFeatures, [ id ]: enabled };
		}
		if ( patch.sidebarSiteNameChange ) {
			stored.sidebarSiteNames = applySidebarSiteNameChange(
				sidebarSiteNamesSchema.catch( {} ).parse( stored.sidebarSiteNames ),
				patch.sidebarSiteNameChange
			);
		}
		if ( patch.sidebarPinToAdd ) {
			const pins = sidebarPinsSchema.catch( [] ).parse( stored.sidebarPins );
			if ( ! pins.includes( patch.sidebarPinToAdd ) )
				stored.sidebarPins = [ ...pins, patch.sidebarPinToAdd ];
		}
		if ( change ) {
			const sections = sidebarSectionsSchema.catch( [] ).parse( stored.sidebarSections );
			const pins = sidebarPinsSchema.catch( [] ).parse( stored.sidebarPins );
			if ( change.type === 'reorderSite' ) {
				const sort = sections.find( ( section ) => section.id === change.sectionId )?.siteSort;
				const manual =
					( sort ?? sidebarSiteSortSchema.parse( stored.sidebarSiteSort ) ) === 'manual';
				Object.assign(
					stored,
					change.workspaceOrder
						? applyWorkspaceSiteOrder(
								sections,
								pins,
								sidebarSiteOrderSchema.parse( stored.sidebarSiteOrder ),
								change,
								manual
						  )
						: applySidebarSiteOrder( sites, sections, pins, change, manual )
				);
			} else if ( change.type === 'reorderChats' ) {
				Object.assign(
					stored,
					applySidebarChatOrder(
						sections,
						pins,
						sidebarChatOrderSchema.catch( {} ).parse( stored.sidebarChatOrder ),
						change
					)
				);
			} else {
				const result = applySidebarSectionChange( sections, pins, change );
				stored.sidebarSections = result.sidebarSections;
				stored.sidebarPins = result.sidebarPins;
			}
		}
		if ( typeof patch.analyticsEnabled === 'boolean' ) {
			// The setting says stats are linked to the account, so turning it back on counts as
			// having seen the usage notice.
			if ( patch.surface && patch.analyticsEnabled && preferences.analyticsOptOut === true ) {
				preferences.usageNoticeSeen = true;
			}
			preferences.analyticsOptOut = ! patch.analyticsEnabled;
		}
	} );

	if ( patch.analyticsEnabled !== false ) {
		await record();
	}
}

// Tour progress is shared across front ends. `.loose()` preserves fields from newer builds.
export const onboardingHintsSchema = z
	.object( {
		walkthroughStep: z
			.enum( [
				'intro',
				'create',
				'composer',
				'annotate',
				'annotate-tools',
				'annotation-context',
				'share',
				'publish',
				'more-sites',
				'try-chat',
				'completed',
				'skipped',
				'ineligible',
			] )
			.optional(),
		walkthroughPause: z
			.object( {
				siteId: z.string().optional(),
				sessionId: z.string().optional(),
				blueprint: z.string().optional(),
			} )
			.loose()
			.nullish(),
		walkthroughGallery: z.literal( 'design' ).nullish(),
		// Saved by older releases and used to recognize returning users.
		tourCompletedVersion: z.number().optional(),
		tourDismissedVersion: z.number().optional(),
		migratedFromClassic: z.boolean().optional(),
		whatsNewSeenVersion: z.number().optional(),
		annotateHintDismissed: z.boolean().optional(),
	} )
	.loose();

export type OnboardingHints = z.infer< typeof onboardingHintsSchema >;

// A newer build can add a step. Leave it on disk and suppress the unsupported tour here.
const storedOnboardingHints = onboardingHintsSchema.extend( {
	walkthroughStep: onboardingHintsSchema.shape.walkthroughStep.catch( 'ineligible' ),
	walkthroughGallery: onboardingHintsSchema.shape.walkthroughGallery.catch( null ),
	walkthroughPause: onboardingHintsSchema.shape.walkthroughPause.catch( null ),
} );

export async function readOnboardingHints(): Promise< OnboardingHints > {
	return storedOnboardingHints
		.catch( {} )
		.parse( ( await readConfig() ).preferences.onboardingHints );
}

export async function writeOnboardingHints( patch: OnboardingHints ): Promise< void > {
	await updateConfig( ( { preferences } ) => {
		preferences.onboardingHints = {
			...preferences.onboardingHints,
			...patch,
		};
	} );
}
