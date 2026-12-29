import {
	DuplicateIcon,
	SquarePenIcon,
	PinIcon,
	PencilIcon,
	RotateCwIcon,
	SelectIcon,
	SlidersVerticalIcon,
	PlayIcon,
	CircleStopIcon,
	SquareIcon,
	PublishIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import { createElement } from 'react';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getSiteTool } from '@/features/sites';
import { __, sprintf } from '@wordpress/i18n';
import { getSettingsCommandAliases } from '@/data/settings-sections';
import type { SiteDetails } from '@/data/core';
import type { useOpenHeaderPanel } from '@/data/use-open-header-panel';
import type { useOpenSettings } from '@/data/use-open-settings';
import type { PaletteCommand } from '@/features/commands/studio-commands';
import type {
	useOpenInDestinations,
	useSiteActions,
	useSiteManagementActions,
} from '@/features/sites';

export function getPreviewCommands(
	site: SiteDetails,
	annotating: boolean,
	reload: () => void,
	annotate: ( active: boolean ) => void
): PaletteCommand[] {
	return [
		{
			id: 'reload',
			group: 'commands',
			scope: 'site',
			label: __( 'Reload' ),
			icon: RotateCwIcon,
			keywords: [ __( 'Refresh' ) ],
			run: reload,
		},
		{
			id: 'annotate',
			group: 'commands',
			scope: 'site',
			label: annotating ? __( 'Exit annotations' ) : __( 'Annotate' ),
			icon: SelectIcon,
			description: getSiteDisplayName( site.name ),
			run: () => annotate( ! annotating ),
		},
	];
}

export function getSiteCommands( {
	site,
	panelShown,
	annotating,
	actions,
	destinations,
	manage,
	settingCommands,
	openSettings,
	openHeaderPanel,
	publishNeedsInput,
	newChat,
	reloadPreview,
	annotate,
	copyUrl,
}: {
	site: SiteDetails;
	panelShown: boolean;
	annotating: boolean;
	actions: ReturnType< typeof useSiteActions >;
	destinations: ReturnType< typeof useOpenInDestinations >;
	manage: ReturnType< typeof useSiteManagementActions >;
	settingCommands: PaletteCommand[];
	openSettings: ReturnType< typeof useOpenSettings >;
	openHeaderPanel: ReturnType< typeof useOpenHeaderPanel >;
	publishNeedsInput: boolean;
	newChat?: () => void;
	reloadPreview: () => void;
	annotate: ( active: boolean ) => void;
	copyUrl: () => void;
} ): PaletteCommand[] {
	const { busy, running, othersRunning } = actions;
	const description = getSiteDisplayName( site.name );
	const keywords: Record< string, string[] > = {
		files: [ __( 'Folder' ), __( 'Directory' ), __( 'Finder' ) ],
		editor: [ __( 'Code editor' ), __( 'IDE' ) ],
		terminal: [ __( 'Shell' ), __( 'Command line' ) ],
		phpmyadmin: [ __( 'Database' ), 'phpMyAdmin', 'SQL', 'MySQL' ],
		'wp-admin': [ __( 'Dashboard' ), 'wp-admin' ],
		'staff-admin': [ __( 'Staff admin' ), 'client', 'wp-admin' ],
	};

	return [
		...( newChat
			? [
					{
						id: 'new-chat',
						group: 'quick' as const,
						label: __( 'New chat' ),
						icon: SquarePenIcon,
						description,
						aliases: [ __( 'Add chat' ), __( 'Create chat' ) ],
						run: newChat,
					},
			  ]
			: [] ),
		...( busy
			? []
			: [
					{
						id: 'lifecycle',
						group: 'quick' as const,
						label: site.running ? __( 'Stop site' ) : __( 'Start site' ),
						icon: site.running ? createElement( SquareIcon, { fill: 'currentColor' } ) : PlayIcon,
						priority: 1,
						description,
						run: actions.toggleRunning,
					},
			  ] ),
		{
			id: 'site-settings',
			group: 'go-to',
			priority: -1,
			label: __( 'Site settings' ),
			aliases: getSettingsCommandAliases( 'site', 'site-settings' ),
			icon: SlidersVerticalIcon,
			description,
			run: () => openSettings( 'site', site.id ),
		},
		{
			id: 'rename-site',
			group: 'commands',
			label: __( 'Rename site…' ),
			aliases: getSettingsCommandAliases( 'site', 'rename-site' ),
			icon: PencilIcon,
			description,
			run: actions.rename,
		},
		...( busy
			? []
			: [
					{
						id: 'admin',
						group: 'go-to' as const,
						label: __( 'Open WordPress Admin' ),
						icon:
							destinations.find( ( destination ) => destination.id === 'wp-admin' )?.logo ??
							getSiteTool( 'admin' ).Icon,
						description,
						keywords: keywords[ 'wp-admin' ],
						run: actions.openAdmin,
					},
					...( site.staffAdmin
						? [
								{
									id: 'staff-admin',
									group: 'go-to' as const,
									label: __( 'Open Staff admin' ),
									icon: getSiteTool( 'staff' ).Icon,
									description,
									keywords: keywords[ 'staff-admin' ],
									run: actions.openStaffAdmin,
								},
						  ]
						: [] ),
					...( site.phpMyAdminSupported !== false
						? [
								{
									id: 'database',
									group: 'go-to' as const,
									label: __( 'Open database' ),
									icon: getSiteTool( 'database' ).Icon,
									description,
									keywords: keywords.phpmyadmin,
									run: actions.openDatabase,
								},
						  ]
						: [] ),
					{
						id: 'email',
						group: 'go-to' as const,
						label: __( 'Open email log' ),
						icon: getSiteTool( 'email' ).Icon,
						description,
						keywords: [ __( 'Inbox' ), __( 'Mail' ), 'wp_mail' ],
						run: actions.openEmail,
					},
					...( site.running
						? [
								{
									id: 'restart',
									group: 'commands' as const,
									label: __( 'Restart site' ),
									icon: RotateCwIcon,
									description,
									run: () => void actions.restart(),
								},
						  ]
						: [] ),
					...( site.running && othersRunning.length
						? [
								{
									id: 'stop-others',
									group: 'commands' as const,
									label: __( 'Stop other sites' ),
									icon: CircleStopIcon,
									run: () => actions.stop( othersRunning ),
								},
						  ]
						: [] ),
			  ] ),
		...( running.length > 1
			? [
					{
						id: 'stop-all',
						group: 'commands' as const,
						label: __( 'Stop all sites' ),
						icon: CircleStopIcon,
						run: () => actions.stop( running ),
					},
			  ]
			: [] ),
		...destinations
			.filter(
				( destination ) =>
					! destination.disabled && destination.id !== 'wp-admin' && destination.id !== 'phpmyadmin'
			)
			.map(
				( destination ): PaletteCommand => ( {
					id: `open-${ destination.id }`,
					group: 'go-to',
					label: sprintf(
						/* translators: %s is the name of the app. E.g. "Open in Cursor" */
						__( 'Open in %s' ),
						destination.label
					),
					icon: destination.logo,
					description,
					keywords: keywords[ destination.id ],
					run: destination.open,
				} )
			),
		...( panelShown && site.running
			? getPreviewCommands( site, annotating, reloadPreview, annotate )
			: [] ),
		{
			id: 'publish',
			group: 'commands',
			label: publishNeedsInput ? __( 'Publish…' ) : __( 'Publish' ),
			icon: PublishIcon,
			description,
			keywords: [ __( 'Share' ), __( 'Preview link' ) ],
			run: () => openHeaderPanel( { panel: 'publish', siteId: site.id, view: 'publish' } ),
		},
		{
			id: 'copy-url',
			group: 'commands',
			label: __( 'Copy site URL' ),
			icon: DuplicateIcon,
			description,
			keywords: [ __( 'Address' ), __( 'Link' ) ],
			run: copyUrl,
		},
		{
			id: 'pin-site',
			group: 'commands',
			label: actions.pinned ? __( 'Unpin' ) : __( 'Pin' ),
			icon: actions.pinned ? UnpinIcon : PinIcon,
			description,
			run: actions.togglePin,
		},
		...manage
			.filter( ( action ) => action.id !== 'delete' && ! action.disabled )
			.map(
				( action ): PaletteCommand => ( {
					id: action.id,
					group: 'commands',
					label:
						action.id === 'duplicate'
							? __( 'Duplicate site' )
							: action.id === 'import'
							? __( 'Import backup…' )
							: action.label,
					icon: action.icon,
					description,
					keywords:
						action.id === 'export' || action.id === 'export-db' ? [ __( 'Backup' ) ] : undefined,
					run: action.run,
				} )
			),
		...settingCommands,
	];
}
