import { SKILL_NAME_PATTERN, type SkillDraft } from '@studio/common/lib/skill-draft';
import {
	applyPinnedModelChange,
	type PinnedModelChange,
} from '@studio/common/lib/user-settings/pinned-models';
import {
	getDefaultSidebarChatSort,
	type SidebarChatSort,
	type SidebarSiteSort,
} from '@studio/common/lib/user-settings/preferences';
import {
	applySidebarChatOrder,
	applySidebarSectionChange,
	applyWorkspaceSiteOrder,
	withSidebarSectionSorts,
	type SidebarSection,
	type SidebarSectionChange,
	type SidebarSiteNameChange,
} from '@studio/common/lib/user-settings/sidebar-sections';
import { __ } from '@wordpress/i18n';
import { readLatestSettings, readSetting, readSettings, writeSettings } from './settings';

// What the user sets in the app and the agent's worker reads: each setting's name and format,
// with its reader and its writer.

const INSTRUCTIONS = 'agent-instructions';
const INSTRUCTIONS_ENABLED = 'agent-instructions-enabled';
const SKILLS = 'skills';
const PREFERENCES = 'preferences';
const SIDEBAR_SITES = 'sidebar-sites';
const TOUR = 'tour';
// Each site has its own setting so a stale tab cannot replace another site's name.
const SITE_NAME_PREFIX = 'sidebar-site-name:';
// A skill's instructions are a setting of their own, so the list stays small.
const skillInstructions = ( name: string ) => `skill:${ name }`;

export interface StoredSkill {
	name: string;
	description: string;
	enabled: boolean;
}

export async function readAgentInstructions(): Promise< { content: string; enabled: boolean } > {
	return {
		content: ( await readSetting< string >( INSTRUCTIONS ) ) ?? '',
		enabled: ( await readSetting< boolean >( INSTRUCTIONS_ENABLED ) ) !== false,
	};
}

export const saveAgentInstructions = ( content: string ) =>
	writeSettings( { [ INSTRUCTIONS ]: content } );

export const setAgentInstructionsEnabled = ( enabled: boolean ) =>
	writeSettings( { [ INSTRUCTIONS_ENABLED ]: enabled } );

export async function readSkills(): Promise< StoredSkill[] > {
	return ( await readSetting< StoredSkill[] >( SKILLS ) ) ?? [];
}

export function readSkillInstructions( name: string ): Promise< string | undefined > {
	return readSetting< string >( skillInstructions( name ) );
}

// Saves a new skill, or the skill `id` under the name its draft has now, and resolves that name.
export async function saveSkill( id: string | null, draft: SkillDraft ): Promise< string > {
	const name = draft.name
		.trim()
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-|-$/g, '' );
	if ( ! SKILL_NAME_PATTERN.test( name ) ) {
		throw new Error( __( 'Give the skill a name.' ) );
	}
	const skills = await readSkills();
	if ( name !== id && skills.some( ( skill ) => skill.name === name ) ) {
		throw new Error( __( 'A skill with this name already exists.' ) );
	}
	const previous = skills.find( ( skill ) => skill.name === id );
	await writeSettings( {
		[ SKILLS ]: [
			...skills.filter( ( skill ) => skill.name !== id ),
			{ name, description: draft.description, enabled: previous?.enabled ?? true },
		],
		[ skillInstructions( name ) ]: draft.instructions,
		...( id && id !== name ? { [ skillInstructions( id ) ]: null } : {} ),
	} );
	return name;
}

export async function setSkillEnabled( name: string, enabled: boolean ): Promise< void > {
	await writeSettings( {
		[ SKILLS ]: ( await readSkills() ).map( ( skill ) =>
			skill.name === name ? { ...skill, enabled } : skill
		),
	} );
}

export async function removeSkill( name: string ): Promise< void > {
	await writeSettings( {
		[ SKILLS ]: ( await readSkills() ).filter( ( skill ) => skill.name !== name ),
		[ skillInstructions( name ) ]: null,
	} );
}

// What a turn of the agent starts from. The app changes it in another JavaScript context, so
// each turn reads it again.
export async function readAgentSettings() {
	await readSettings( { fresh: true } );
	const [ instructions, skills, preferences ] = await Promise.all( [
		readAgentInstructions(),
		readSkills(),
		readSetting< { agentAutoMode?: boolean; promptSuggestions?: boolean } >( PREFERENCES ),
	] );
	return {
		instructions: instructions.enabled ? instructions.content : undefined,
		skills: skills.filter( ( skill ) => skill.enabled ),
		autoMode: preferences?.agentAutoMode,
		promptSuggestions: preferences?.promptSuggestions !== false,
	};
}

// The ids of the account's sites the user keeps in the sidebar, in all their browsers.
export async function readSidebarSites( { fresh = false } = {} ): Promise< number[] > {
	return ( ( await readSettings( { fresh } ) )[ SIDEBAR_SITES ] as number[] | undefined ) ?? [];
}

export async function keepSiteInSidebar( id: number, keep: boolean ): Promise< void > {
	const kept = ( await readSidebarSites() ).filter( ( site ) => site !== id );
	await writeSettings( { [ SIDEBAR_SITES ]: keep ? [ ...kept, id ] : kept } );
}

export async function readTourProgress< T >(): Promise< Partial< T > > {
	return ( await readSetting< Partial< T > >( TOUR ) ) ?? {};
}

export async function updateTourProgress< T >( patch: Partial< T > ): Promise< void > {
	await writeSettings( { [ TOUR ]: { ...( await readTourProgress< T >() ), ...patch } } );
}

// Whether the user turned usage statistics off, kept as the other apps keep it. A stored
// `analyticsEnabled` is a default saved with other preferences, not the user's choice.
export async function readAnalyticsOptOut(): Promise< boolean > {
	const preferences = ( await readLatestSettings() )[ PREFERENCES ];
	return ( preferences as StoredPreferences | undefined )?.analyticsOptOut === true;
}

// The preferences this module changes by more than replacing a value.
interface StoredPreferences {
	analyticsEnabled?: boolean;
	analyticsOptOut?: boolean;
	pinnedModels?: string[];
	pinnedModelEfforts?: Record< string, string >;
	sidebarPins?: string[];
	sidebarSections?: SidebarSection[];
	sidebarSiteOrder?: string[];
	sidebarSiteSort?: SidebarSiteSort;
	sidebarChatSort?: SidebarChatSort;
	sidebarChatOrder?: Record< string, string[] >;
}

export interface PreferencesChange {
	sidebarSectionChange?: SidebarSectionChange;
	sidebarPinToAdd?: string;
	sidebarSiteNameChange?: SidebarSiteNameChange;
	pinnedModelChange?: PinnedModelChange;
	pinnedEffortChange?: { key: string; level: string | null };
}

async function storedPreferences< T extends StoredPreferences >( defaults: T ): Promise< T > {
	return { ...defaults, ...( await readSetting< Partial< T > >( PREFERENCES ) ) };
}

// The user's preferences over the app's `defaults`, with each sidebar section's sorts filled in.
export async function readPreferences< T extends StoredPreferences >( defaults: T ): Promise< T > {
	const preferences = await storedPreferences( defaults );
	const sidebarSiteNames: Record< string, string > = {};
	for ( const [ key, value ] of Object.entries( await readSettings() ) ) {
		if ( key.startsWith( SITE_NAME_PREFIX ) && typeof value === 'string' )
			sidebarSiteNames[ key.slice( SITE_NAME_PREFIX.length ) ] = value;
	}
	return {
		...preferences,
		analyticsEnabled: preferences.analyticsOptOut !== true,
		sidebarSiteNames,
		sidebarSections: withSidebarSectionSorts(
			preferences.sidebarSections ?? [],
			preferences.sidebarSiteSort ?? 'manual',
			preferences.sidebarChatSort ?? getDefaultSidebarChatSort( preferences.sidebarChatOrder ?? {} )
		),
	};
}

// Changes preferences by name, where null goes back to the default, and applies the edits to
// the pinned models and the sidebar's sections as the Desktop app does.
export async function updatePreferences< T extends StoredPreferences >(
	defaults: T,
	{ sidebarSiteNameChange, ...patch }: PreferencesChange & { [ Name in keyof T ]?: unknown }
): Promise< void > {
	const changes: Record< string, unknown > = {};
	if ( sidebarSiteNameChange ) {
		changes[ SITE_NAME_PREFIX + sidebarSiteNameChange.siteId ] = sidebarSiteNameChange.name;
		if ( Object.keys( patch ).length === 0 ) return writeSettings( changes );
	}
	const {
		sidebarSectionChange,
		sidebarPinToAdd,
		pinnedModelChange,
		pinnedEffortChange,
		...values
	} = patch;
	const next: StoredPreferences = { ...( await storedPreferences( defaults ) ) };
	for ( const [ name, value ] of Object.entries( values ) ) {
		Object.assign( next, { [ name ]: value ?? defaults[ name as keyof T ] } );
	}
	if ( typeof values.analyticsEnabled === 'boolean' ) {
		next.analyticsOptOut = ! values.analyticsEnabled;
	}
	if ( pinnedModelChange ) {
		next.pinnedModels = applyPinnedModelChange( next.pinnedModels ?? [], pinnedModelChange );
	}
	if ( pinnedEffortChange ) {
		const { [ pinnedEffortChange.key ]: _removed, ...efforts } = next.pinnedModelEfforts ?? {};
		next.pinnedModelEfforts = pinnedEffortChange.level
			? { ...efforts, [ pinnedEffortChange.key ]: pinnedEffortChange.level }
			: efforts;
	}
	if ( sidebarPinToAdd ) {
		next.sidebarPins = [ ...new Set( [ ...( next.sidebarPins ?? [] ), sidebarPinToAdd ] ) ];
	}
	const pins = next.sidebarPins ?? [];
	const sections = next.sidebarSections ?? [];
	if ( sidebarSectionChange?.type === 'reorderChats' ) {
		Object.assign(
			next,
			applySidebarChatOrder( sections, pins, next.sidebarChatOrder ?? {}, sidebarSectionChange )
		);
	} else if ( sidebarSectionChange?.type === 'reorderSite' ) {
		if ( sidebarSectionChange.workspaceOrder ) {
			Object.assign(
				next,
				applyWorkspaceSiteOrder( sections, pins, next.sidebarSiteOrder, sidebarSectionChange, true )
			);
		}
	} else if ( sidebarSectionChange ) {
		Object.assign( next, applySidebarSectionChange( sections, pins, sidebarSectionChange ) );
	}
	await writeSettings( { ...changes, [ PREFERENCES ]: next } );
}
