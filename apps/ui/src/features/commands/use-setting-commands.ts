import { getLocalizedLink, REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
import { MapIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { hasAiProviderChoice, useAiSettings } from '@/data/queries/use-ai-settings';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useResetAppearance, useResetInterface } from '@/data/queries/use-reset-interface';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenSettings } from '@/data/use-open-settings';
import { getSettingCommands } from '@/features/commands/studio-commands';
import { useReplayTour } from '@/features/tour';
import type { SiteDetails, UserPreferences } from '@/data/core';
import type { PaletteCommand, SettingToggles } from '@/features/commands/studio-commands';

function useSettingToggles( preferences: UserPreferences | undefined ): SettingToggles {
	const { showRecentChats, autoCollapseSites } = useSidebarPreferences();
	const save = useSaveUserPreferences();
	const toggle = (
		key: keyof UserPreferences,
		checked: boolean | undefined,
		label: string | undefined,
		success: string
	) => ( {
		checked: !! checked,
		label,
		run: () => {
			if ( save.isPending ) return;
			save.mutate(
				{ [ key ]: ! checked },
				{
					onSuccess: () => toast.success( success ),
					onError: () => toast.error( __( 'Couldn’t save your settings' ) ),
				}
			);
		},
	} );
	if ( ! preferences ) {
		return {};
	}
	return {
		'hide-frontend-admin-bar': toggle(
			'hideFrontendAdminBar',
			preferences.hideFrontendAdminBar,
			preferences.hideFrontendAdminBar
				? __( 'Show WordPress admin bar by default' )
				: __( 'Hide WordPress admin bar by default' ),
			preferences.hideFrontendAdminBar
				? __( 'WordPress admin bar shown by default.' )
				: __( 'WordPress admin bar hidden by default.' )
		),
		'show-recent-chats': toggle(
			'showRecentChats',
			showRecentChats,
			showRecentChats ? __( 'Hide recent chats' ) : __( 'Show recent chats' ),
			showRecentChats ? __( 'Recent chats hidden.' ) : __( 'Recent chats shown.' )
		),
		'collapse-sidebar-groups': toggle(
			'autoCollapseSites',
			autoCollapseSites,
			autoCollapseSites ? __( 'Allow multiple sites to stay expanded' ) : undefined,
			autoCollapseSites
				? __( 'Multiple sites can now stay expanded.' )
				: __( 'Only one site will stay expanded at a time.' )
		),
		'batch-notes': toggle(
			'batchAnnotations',
			preferences.batchAnnotations ?? true,
			preferences.batchAnnotations ?? true ? __( 'Send annotations one at a time' ) : undefined,
			preferences.batchAnnotations ?? true
				? __( 'Annotations will be sent one at a time.' )
				: __( 'Annotations will be sent together.' )
		),
		'prompt-suggestions': toggle(
			'promptSuggestions',
			preferences.promptSuggestions ?? true,
			preferences.promptSuggestions ?? true ? __( 'Stop suggesting your next message' ) : undefined,
			preferences.promptSuggestions ?? true
				? __( 'Message suggestions are off.' )
				: __( 'Message suggestions are on.' )
		),

		'open-chat-on-site-start': toggle(
			'openChatOnSiteStart',
			preferences.openChatOnSiteStart,
			preferences.openChatOnSiteStart ? __( 'Hide chat when a site starts' ) : undefined,
			preferences.openChatOnSiteStart
				? __( 'Sites will start with the panel expanded.' )
				: __( 'Sites will start with chat.' )
		),
		...( ! preferences.analyticsEnabled && {
			'usage-statistics': toggle(
				'analyticsEnabled',
				false,
				__( 'Share usage data' ),
				__( 'You’re now sharing usage data' )
			),
		} ),
	};
}

export function useSettingCommands(
	scope: 'studio' | 'site',
	site?: SiteDetails
): PaletteCommand[] {
	const openSettings = useOpenSettings();
	const { data: preferences } = useUserPreferences();
	const toggles = useSettingToggles( preferences );
	const user = useAuthUser();
	const { data: aiSettings } = useAiSettings();
	const connector = useConnector();
	const locale = useUserLocale();
	const resetAppearance = useResetAppearance();
	const resetInterface = useResetInterface();
	const replayTour = useReplayTour();

	const commands = getSettingCommands( {
		scope,
		site,
		signedIn: ! user.isSuccess || !! user.data,
		hasAiProviderChoice: hasAiProviderChoice( aiSettings ),
		chatArchivePreference: preferences?.confirmChatArchive !== undefined,
		followUpPreference: preferences?.followUpBehavior !== undefined,
		experimentalFeatures: preferences?.experimentalFeatures,
		localMachine: connector.capabilities.localMachine,
		loopbackSignIn: connector.capabilities.loopbackSignIn,
		globalSkills: connector.capabilities.globalSkills,
		checkpoints: connector.capabilities.checkpoints,
		bots: connector.capabilities.localMachine && preferences?.multiplayer,
		toggles,
		actions: {
			'reset-appearance': {
				aliases: [ __( 'Reset appearance tint' ) ],
				run: resetAppearance.reset,
			},
			'reset-interface': { run: resetInterface.reset },
			documentation: {
				group: 'go-to',
				label: __( 'Open documentation' ),
				run: () => {
					void connector.openExternalUrl( getLocalizedLink( locale, 'docsStudio' ) );
				},
			},
			'report-issue': {
				group: 'go-to',
				run: () => {
					void connector.openExternalUrl( REPORT_ISSUE_URL );
				},
			},
		},
		openSettings,
	} );
	if ( scope === 'studio' && connector.capabilities.interactiveTour ) {
		commands.push( {
			id: 'take-tour',
			group: 'commands',
			label: __( 'Take a tour' ),
			icon: MapIcon,
			aliases: [ __( 'Getting started' ) ],
			keywords: [ __( 'Tour guide' ) ],
			run: () => {
				void replayTour().catch( () =>
					toast.error( __( 'Could not start the tour. Please try again.' ) )
				);
			},
		} );
	}
	return commands;
}
