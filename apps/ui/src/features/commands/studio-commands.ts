import { isMysqlSite } from '@/data/mysql-site';
import type { usePanelCommand } from '@/data/use-panel-command';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import {
	AvatarIcon,
	LoginIcon,
	SettingsIcon,
	PlugIcon,
	PlusIcon,
	AppearanceIcon,
	ArchiveIcon,
	ChatIcon,
	CollapseAllIcon,
	MessageSquareTextIcon,
	PinIcon,
	PencilIcon,
	WorkspaceNavigationIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { getLiveSiteDomain, isLiveSiteId } from '@/data/queries/use-live-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSections, getSettingsCommandAliases } from '@/data/settings-sections';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getSiteType, siteIcons } from '@/data/site-environment';
import { AppIcon } from '@/features/sites';
import { ProviderLogo } from '@/lib/provider-logo';
import { getSessionTitle } from '@/features/chats';
import type {
	AiSessionSummary,
	SiteDetails,
	UserPreferences,
	WritableUserPreferences,
} from '@/data/core';
import type { useOpenSettings } from '@/data/use-open-settings';
import type { useChatActions } from '@/features/chats';
import { createElement } from 'react';
import type { Command } from '@studio/ds';

export const GROUPS = [ 'quick', 'commands', 'go-to', 'recent', 'chats', 'sites' ] as const;
export type GroupId = ( typeof GROUPS )[ number ];

export type PaletteCommand = {
	id: string;
	group: GroupId;
	scope?: 'site' | 'chat';
	label: string;
	excerpt?: string;
	icon: Command[ 'icon' ];
	description?: string;
	// Other names, ranked like the label.
	aliases?: string[];
	keywords?: string[];
	// Orders commands within a group; lower comes first.
	priority?: number;
	// Recent chats show only before typing; every chat only while searching.
	browseOnly?: boolean;
	searchOnly?: boolean;
	run: () => void;
};

export type PaletteChat = { session: AiSessionSummary; site?: SiteDetails };

export type SettingToggles = Record<
	string,
	{ checked: boolean; label?: string; run: () => void }
>;
export type SettingActions = Record<
	string,
	{ label?: string; aliases?: string[]; group?: 'go-to' | 'commands'; run: () => void }
>;

type OpenSettings = ReturnType< typeof useOpenSettings >;

const RECENT_CHATS_LIMIT = 5;

export function getGroupLabel( group: GroupId ) {
	return {
		quick: __( 'Quick actions' ),
		recent: __( 'Chats' ),
		'go-to': __( 'Go to' ),
		commands: __( 'Commands' ),
		sites: __( 'Sites' ),
		chats: __( 'Chats' ),
	}[ group ];
}

// Most recently updated first. Channels are only there with Multiplayer mode on.
export function getPaletteChats(
	sessions: AiSessionSummary[],
	sites: SiteDetails[],
	multiplayer?: boolean
): PaletteChat[] {
	return sessions
		.filter( ( session ) => multiplayer || ! session.channelId )
		.map( ( session ) => ( { session, site: findAiSessionOwnerSite( sites, session ) } ) )
		.sort(
			( a, b ) =>
				( Date.parse( b.session.updatedAt ) || 0 ) - ( Date.parse( a.session.updatedAt ) || 0 )
		);
}

function getPaletteSiteName( site: SiteDetails ) {
	return isLiveSiteId( site.id ) ? getRemoteSiteName( site ) : getSiteDisplayName( site.name );
}

export function getSiteNavigationCommands(
	sites: SiteDetails[],
	openSite: ( site: SiteDetails ) => void
): PaletteCommand[] {
	return sites.map( ( site ) => {
		const domain = site.customDomain || getLiveSiteDomain( site );
		const label = getPaletteSiteName( site );
		return {
			id: `site-${ site.id }`,
			group: 'sites',
			label,
			description: domain && label !== domain ? domain : undefined,
			icon: siteIcons[ getSiteType( site.liveRemote?.site ) ],
			keywords: [ domain, site.url ?? '' ],
			run: () => openSite( site ),
		};
	} );
}

export function getAppCommands( {
	sites,
	chats,
	colorScheme,
	sidebarOpen,
	panelCommand,
	settingCommands,
	guestLogin,
	openAddSite,
	openSettings,
	openSite,
	openChat,
	savePreferences,
	toggleSidebar,
	openFeedback,
	collapseAll,
}: {
	sites: SiteDetails[];
	chats: PaletteChat[];
	colorScheme: 'light' | 'dark';
	sidebarOpen: boolean;
	panelCommand?: ReturnType< typeof usePanelCommand >;
	settingCommands: PaletteCommand[];
	guestLogin?: ( signup: boolean ) => void;
	openAddSite: () => void;
	openSettings: () => void;
	openSite: ( site: SiteDetails, session?: AiSessionSummary ) => void;
	openChat: ( session: AiSessionSummary ) => void;
	savePreferences: ( preferences: Partial< WritableUserPreferences > ) => void;
	toggleSidebar?: () => void;
	// Absent where the host can't send feedback.
	openFeedback?: () => void;
	// Set while the sidebar has more than one site unfolded.
	collapseAll?: () => void;
} ): PaletteCommand[] {
	const chatCommand = ( { session, site }: PaletteChat ) => ( {
		label: getSessionTitle( session ),
		icon: ChatIcon,
		description: [ site && getPaletteSiteName( site ), session.archived && __( 'Archived' ) ]
			.filter( Boolean )
			.join( ' · ' ),
		run: () => openChat( session ),
	} );

	const newSite: PaletteCommand = {
		id: 'new-site',
		group: 'quick',
		label: __( 'New site…' ),
		icon: PlusIcon,
		aliases: [ __( 'Add site' ), __( 'Create site' ) ],
		run: openAddSite,
	};
	if ( guestLogin )
		return [
			{
				id: 'login',
				group: 'quick',
				label: __( 'Log in to WordPress.com' ),
				icon: LoginIcon,
				aliases: [ __( 'Sign in' ) ],
				run: () => guestLogin( false ),
			},
			{
				id: 'create-account',
				group: 'quick',
				label: __( 'Create a WordPress.com account' ),
				icon: AvatarIcon,
				aliases: [ __( 'Sign up' ), __( 'Create account' ) ],
				run: () => guestLogin( true ),
			},
			newSite,
		];
	return [
		newSite,
		{
			id: 'settings',
			group: 'go-to',
			label: __( 'Settings' ),
			icon: SettingsIcon,
			priority: -2,
			aliases: [
				__( 'App settings' ),
				__( 'Open settings' ),
				__( 'Preferences' ),
				...getSettingsCommandAliases( 'studio', 'settings' ),
			],
			run: openSettings,
		},
		...chats
			.filter( ( chat ) => chat.site && ! chat.session.archived )
			.slice( 0, RECENT_CHATS_LIMIT )
			.map(
				( chat ): PaletteCommand => ( {
					id: `recent-${ chat.session.id }`,
					group: 'recent',
					browseOnly: true,
					...chatCommand( chat ),
				} )
			),
		{
			id: 'color-scheme',
			group: 'commands',
			label: colorScheme === 'dark' ? __( 'Use light mode' ) : __( 'Use dark mode' ),
			icon: AppearanceIcon,
			aliases: [ __( 'Toggle theme' ) ],
			keywords: [ __( 'Appearance' ), __( 'Theme' ), __( 'Dark mode' ), __( 'Light mode' ) ],
			run: () => savePreferences( { colorScheme: colorScheme === 'dark' ? 'light' : 'dark' } ),
		},
		...settingCommands,
		...( toggleSidebar
			? [
					{
						id: 'sidebar',
						group: 'commands' as const,
						label: sidebarOpen ? __( 'Hide sidebar' ) : __( 'Show sidebar' ),
						icon: createElement( WorkspaceNavigationIcon, { glyph: 'panel' } ),
						keywords: [ __( 'Toggle sidebar' ) ],
						run: toggleSidebar,
					},
			  ]
			: [] ),
		...( panelCommand
			? [
					{
						id: panelCommand.name,
						group: 'commands' as const,
						label: panelCommand.displayName,
						keywords: [ __( 'Split view' ), __( 'Layout' ) ],
						icon: panelCommand.icon,
						run: panelCommand.run,
					},
			  ]
			: [] ),
		...( openFeedback
			? [
					{
						id: 'send-feedback',
						group: 'go-to' as const,
						label: __( 'Send feedback…' ),
						icon: MessageSquareTextIcon,
						aliases: [ __( 'Feedback' ) ],
						keywords: [ __( 'Report a bug' ), __( 'Feature request' ) ],
						run: openFeedback,
					},
			  ]
			: [] ),
		...( collapseAll
			? [
					{
						id: 'collapse-all',
						group: 'commands' as const,
						label: __( 'Collapse all' ),
						icon: CollapseAllIcon,
						aliases: [ __( 'Collapse all sites' ) ],
						run: collapseAll,
					},
			  ]
			: [] ),
		...getSiteNavigationCommands( sites, openSite ),
		...chats.map(
			( chat ): PaletteCommand => ( {
				id: `chat-${ chat.session.id }`,
				group: 'chats',
				searchOnly: true,
				...chatCommand( chat ),
			} )
		),
	];
}

// The settings registry chooses palette destinations and actions independently of Settings search.
export function getSettingCommands( {
	scope,
	site,
	signedIn,
	hasAiProviderChoice,
	chatArchivePreference,
	followUpPreference,
	experimentalFeatures,
	localMachine,
	loopbackSignIn,
	globalSkills,
	checkpoints,
	bots,
	toggles,
	actions = {},
	openSettings,
}: {
	scope: 'studio' | 'site';
	site?: SiteDetails;
	signedIn: boolean;
	hasAiProviderChoice?: boolean;
	chatArchivePreference?: boolean;
	followUpPreference?: boolean;
	experimentalFeatures?: UserPreferences[ 'experimentalFeatures' ];
	localMachine?: boolean;
	loopbackSignIn?: boolean;
	globalSkills?: boolean;
	checkpoints?: boolean;
	bots?: boolean;
	// The boolean preferences setting commands turn on or off in place, by the
	// id of their row in Settings.
	toggles: SettingToggles;
	actions?: SettingActions;
	openSettings: OpenSettings;
} ): PaletteCommand[] {
	const idPrefix = scope === 'site' ? 'site-settings' : 'settings';
	if ( scope === 'site' && ! site ) return [];
	return getSections( scope, {
		signedIn,
		hasAiProviderChoice,
		chatArchivePreference,
		followUpPreference,
		experimentalFeatures,
		localMachine,
		loopbackSignIn,
		globalSkills,
		checkpoints,
		siteOnMysql: !! site && isMysqlSite( site ),
		bots,
	} ).flatMap( ( section ) => {
		const folded = section.settings.filter( ( entry ) => entry.palette === 'section' );
		const navigation: PaletteCommand[] = ! section.command
			? [
					{
						id: `${ idPrefix }-${ section.id }`,
						group: 'go-to',
						label: section.label,
						aliases: [
							...( section.aliases ?? [] ),
							...folded.flatMap( ( entry ) => [ entry.title, ...( entry.aliases ?? [] ) ] ),
						],
						icon: section.icon,
						description: site && getSiteDisplayName( site.name ),
						run: () => {
							const focus = folded.find( ( entry ) => entry.id )?.id;
							if ( focus ) openSettings( section.id, site?.id, focus );
							else openSettings( section.id, site?.id );
						},
					},
			  ]
			: [];
		return [
			...navigation,
			...section.settings.flatMap(
				( { id, title, icon, providerLogo, appIcon, aliases, palette } ): PaletteCommand[] => {
					if ( palette !== 'navigate' && palette !== 'action' ) return [];
					const toggle =
						palette === 'action' && scope === 'studio' && id ? toggles[ id ] : undefined;
					const action =
						palette === 'action' && scope === 'studio' && id ? actions[ id ] : undefined;
					if ( palette === 'action' && ! toggle && ! action ) return [];
					const logo = providerLogo && createElement( ProviderLogo, providerLogo );
					return [
						{
							id: `${ idPrefix }-${ section.id }-${ id }`,
							group: action?.group ?? ( palette === 'action' ? 'commands' : 'go-to' ),
							label:
								toggle?.label ??
								( toggle?.checked
									? sprintf(
											/* translators: %s: the name of a setting. */
											__( 'Turn off “%s”' ),
											title
									  )
									: action?.label ?? title ),
							aliases: [ title, ...( aliases ?? [] ), ...( action?.aliases ?? [] ) ],
							icon: appIcon
								? createElement( AppIcon, {
										app: appIcon,
										fallback: logo ?? createElement( PlugIcon ),
								  } )
								: logo ?? icon ?? section.icon,
							description: site && getSiteDisplayName( site.name ),
							run: toggle?.run ?? action?.run ?? ( () => openSettings( section.id, site?.id, id ) ),
						},
					];
				}
			),
		];
	} );
}

export function getChatCommands(
	session: AiSessionSummary,
	actions: ReturnType< typeof useChatActions >
): PaletteCommand[] {
	if ( session.isChannelMain ) return [];
	const description = getSessionTitle( session );
	return [
		{
			id: 'pin-chat',
			group: 'commands',
			scope: 'chat',
			label: actions.pinned ? __( 'Unpin chat' ) : __( 'Pin chat' ),
			icon: actions.pinned ? UnpinIcon : PinIcon,
			description,
			run: actions.togglePin,
		},
		{
			id: 'rename-chat',
			group: 'commands',
			scope: 'chat',
			label: __( 'Rename chat…' ),
			icon: PencilIcon,
			description,
			run: actions.rename,
		},
		...( actions.archiveBlocked
			? []
			: [
					{
						id: 'archive-chat',
						group: 'commands' as const,
						scope: 'chat' as const,
						label: __( 'Archive chat' ),
						icon: ArchiveIcon,
						description,
						run: actions.archive,
					},
			  ] ),
	];
}
