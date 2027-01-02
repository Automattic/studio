import {
	EXPERIMENTAL_FEATURE_IDS,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';
import { supportedLocales } from '@studio/common/lib/locale';
import { SUPPORTED_BROWSERS } from '@studio/common/lib/user-settings/browser';
import { SUPPORTED_EDITORS } from '@studio/common/lib/user-settings/editor';
import {
	PREVIEW_TOOLBAR_ACTIONS,
	BOT_STEP_MODES,
	QUIT_SITES_BEHAVIORS,
	SIDEBAR_CHAT_SORTS,
	SIDEBAR_PINNED_SORTS,
	SIDEBAR_SITE_SORTS,
	SUPPORTED_COLOR_SCHEMES,
} from '@studio/common/lib/user-settings/preferences';
import { SUPPORTED_TERMINALS } from '@studio/common/lib/user-settings/terminal';
import { SPEECH_MODEL_IDS } from '@studio/common/lib/voice-input-format';
import { SITES_PROVIDER_IDS } from '@studio/providers';
import type {
	UserPreferences,
	UserPreferencesPatch,
} from '@studio/common/lib/user-settings/user-preferences';

// Settings that guard the agent or record the user's consent: the user approves each change.
export const UI_GUARDED_SETTINGS = [
	'agentAutoMode',
	'confirmChatArchive',
	'analyticsEnabled',
	'checkpointsEnabled',
] as const;

// An experimental feature's setting is `experimental.<id>`.
const EXPERIMENTAL_PREFIX = 'experimental.';

export function isGuardedUiSetting( key: string ): boolean {
	return (
		( UI_GUARDED_SETTINGS as readonly string[] ).includes( key ) ||
		key.startsWith( EXPERIMENTAL_PREFIX )
	);
}

type Setting =
	| { type: 'boolean' }
	| { type: 'enum'; options: readonly string[] }
	| { type: 'list'; options: readonly string[] }
	| { type: 'number'; min: number; max: number }
	| { type: 'color' }
	| { type: 'text' };

const BOOLEAN = { type: 'boolean' } as const;

// The settings the agent can change, by the key the preferences hold them under.
const SETTINGS = {
	colorScheme: { type: 'enum', options: SUPPORTED_COLOR_SCHEMES },
	accentColor: { type: 'color' },
	tintIntensity: { type: 'number', min: 0, max: 100 },
	contrast: { type: 'number', min: 0, max: 100 },
	locale: { type: 'enum', options: supportedLocales },
	editor: { type: 'enum', options: SUPPORTED_EDITORS },
	browser: { type: 'enum', options: SUPPORTED_BROWSERS },
	terminal: { type: 'enum', options: SUPPORTED_TERMINALS },
	quitSitesBehavior: { type: 'enum', options: QUIT_SITES_BEHAVIORS },
	defaultSiteDirectory: { type: 'text' },
	defaultHostingProvider: { type: 'enum', options: SITES_PROVIDER_IDS },
	autoStartSiteOnChat: BOOLEAN,
	openChatOnSiteStart: BOOLEAN,
	hideFrontendAdminBar: BOOLEAN,
	checkpointsEnabled: BOOLEAN,
	previewToolbar: { type: 'list', options: PREVIEW_TOOLBAR_ACTIONS },
	batchAnnotations: BOOLEAN,
	promptSuggestions: BOOLEAN,
	followUpBehavior: { type: 'enum', options: [ 'queue', 'steer' ] },
	speechModel: { type: 'enum', options: SPEECH_MODEL_IDS },
	showRecentChats: BOOLEAN,
	autoCollapseSites: BOOLEAN,
	confirmChatArchive: BOOLEAN,
	botStepMode: { type: 'enum', options: BOT_STEP_MODES },
	sidebarPinnedSort: { type: 'enum', options: SIDEBAR_PINNED_SORTS },
	sidebarSiteSort: { type: 'enum', options: SIDEBAR_SITE_SORTS },
	sidebarChatSort: { type: 'enum', options: SIDEBAR_CHAT_SORTS },
	agentAutoMode: BOOLEAN,
	analyticsEnabled: BOOLEAN,
} as const satisfies Partial<
	Record< keyof UserPreferences & keyof UserPreferencesPatch, Setting >
>;

type SettingKey = keyof typeof SETTINGS;

// Every other preference the app saves, with why the agent can't change it. A new preference
// fails the typecheck until it is in one of these two lists.
const NOT_AGENT_SETTINGS = {
	experimentalFeatureChange: 'use experimental.<id>',
	pinnedModelChange: 'the user picks their favorite models',
	pinnedEffortChange: 'the user picks their favorite models',
	sidebarPins: 'use ui_layout or ui_chats to pin',
	sidebarPinToAdd: 'use ui_layout or ui_chats to pin',
	sidebarSectionChange: 'the user arranges their sidebar',
	sidebarGroupOrder: 'the user arranges their sidebar',
	sidebarSiteNameChange: 'the user arranges their sidebar',
	sidebarChatOrder: 'the user arranges their sidebar',
	microphone: 'the agent does not see which microphones are connected',
	surface: 'it is not a setting',
} as const satisfies Record< Exclude< keyof UserPreferencesPatch, SettingKey >, string >;

const isSettingKey = ( key: string ): key is SettingKey => key in SETTINGS;

interface UiSettingState {
	key: string;
	value: unknown;
	// The values an enumerated setting accepts.
	options?: readonly string[];
	guarded?: true;
}

// Every setting the agent can change, with its value now.
export function describeSettings( preferences: UserPreferences ): UiSettingState[] {
	return [
		...( Object.keys( SETTINGS ) as SettingKey[] ).map( ( key ) => {
			const setting: Setting = SETTINGS[ key ];
			return {
				key,
				value: preferences[ key ] ?? null,
				...( 'options' in setting && { options: setting.options } ),
				...( isGuardedUiSetting( key ) && { guarded: true as const } ),
			};
		} ),
		...Object.entries( preferences.experimentalFeatures ).map( ( [ id, enabled ] ) => ( {
			key: EXPERIMENTAL_PREFIX + id,
			value: enabled,
			guarded: true as const,
		} ) ),
	];
}

function check( setting: Setting, value: unknown ): string | undefined {
	switch ( setting.type ) {
		case 'boolean':
			return typeof value === 'boolean' ? undefined : 'takes true or false';
		case 'enum':
			return setting.options.includes( value as string )
				? undefined
				: `takes one of: ${ setting.options.join( ', ' ) }`;
		case 'list':
			return Array.isArray( value ) && value.every( ( item ) => setting.options.includes( item ) )
				? undefined
				: `takes a list of: ${ setting.options.join( ', ' ) }`;
		case 'number':
			return typeof value === 'number' && value >= setting.min && value <= setting.max
				? undefined
				: `takes a number from ${ setting.min } to ${ setting.max }`;
		case 'color':
			return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test( value )
				? undefined
				: 'takes a color as #rrggbb';
		case 'text':
			return typeof value === 'string' && value.trim() ? undefined : 'takes text';
	}
}

// The saves that make `changes`, each one a patch of the preferences. Throws, naming every
// problem, before anything is saved.
export function toPreferencePatches(
	changes: Record< string, unknown >,
	experimentalFeatures: UserPreferences[ 'experimentalFeatures' ]
): UserPreferencesPatch[] {
	const problems: string[] = [];
	const values: Record< string, unknown > = {};
	const features: UserPreferencesPatch[] = [];
	for ( const [ key, value ] of Object.entries( changes ) ) {
		if ( key.startsWith( EXPERIMENTAL_PREFIX ) ) {
			const id = key.slice( EXPERIMENTAL_PREFIX.length ) as ExperimentalFeatureId;
			if ( ! EXPERIMENTAL_FEATURE_IDS.includes( id ) || ! ( id in experimentalFeatures ) ) {
				problems.push( `${ key } is not a setting` );
			} else if ( typeof value !== 'boolean' ) {
				problems.push( `${ key } takes true or false` );
			} else {
				features.push( { experimentalFeatureChange: { id, enabled: value } } );
			}
			continue;
		}
		if ( ! isSettingKey( key ) ) {
			const reason =
				key in NOT_AGENT_SETTINGS
					? ` you can change (${ NOT_AGENT_SETTINGS[ key as keyof typeof NOT_AGENT_SETTINGS ] })`
					: '';
			problems.push( `${ key } is not a setting${ reason }` );
			continue;
		}
		const problem = value === null ? undefined : check( SETTINGS[ key ], value );
		if ( problem ) {
			problems.push( `${ key } ${ problem }` );
		} else {
			values[ key ] = value;
		}
	}
	if ( problems.length ) {
		throw new Error( `Nothing was changed: ${ problems.join( '; ' ) }.` );
	}
	return [
		...( Object.keys( values ).length ? [ values as UserPreferencesPatch ] : [] ),
		...features,
	];
}
