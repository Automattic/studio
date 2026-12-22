import { getLocalizedLink, REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
import { supportedLocaleNames } from '@studio/common/lib/locale';
import { SUPPORTED_BROWSERS, browserConfig } from '@studio/common/lib/user-settings/browser';
import { SUPPORTED_EDITORS, supportedEditorConfig } from '@studio/common/lib/user-settings/editor';
import {
	getColorTint,
	INTERFACE_PREFERENCE_DEFAULTS,
	isDefaultColorTint,
} from '@studio/common/lib/user-settings/preferences';
import {
	DEFAULT_TERMINAL,
	getTerminalName,
	SUPPORTED_TERMINALS,
	terminalConfig,
} from '@studio/common/lib/user-settings/terminal';
import { Input, Button } from '@studio/ds';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useState } from 'react';
import { useConnector } from '@/data/core';
import { persister } from '@/data/core/query-client';
import {
	useAgentInstructionsEnabled,
	useSetAgentInstructionsEnabled,
} from '@/data/queries/use-agent-instructions';
import { useInstalledApps } from '@/data/queries/use-installed-apps';
import { useResetAppearance, useResetInterface } from '@/data/queries/use-reset-interface';
import { useSites } from '@/data/queries/use-sites';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { hasCustomPanelLayout } from '@/data/resizable-panels';
import { getAppSettingLabels } from '@/data/settings-sections';
import {
	getSiteConfirmationOption,
	getSiteConfirmationSettingLabel,
} from '@/data/site-confirmations';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useSidebarView } from '@/data/use-sidebar-view';
import { AutomaticCheckpointsRow } from '../automatic-checkpoints-row';
import { SettingsHelpLink } from '../settings-help-link';
import { AccountSection } from './account-section';
import { ColorTintSettings } from './color-tint-settings';
import { InstructionsEditor } from './instructions-editor';
import { UNSET, toPreferencesFormData, toPreferencesPatch } from './preferences';
import {
	SettingsGroup,
	SettingsLoadState,
	SettingsRow,
	SettingsSectionLink,
	SettingsSelect,
	SettingsToggle,
} from './rows';
import { SidebarSettings } from './sidebar-settings';
import { StudioCliSection } from './studio-cli-section';
import styles from './style.module.css';
import { WapuuScore } from './wapuu-score';
import type { PreferencesFormData } from './preferences';
import type {
	ColorScheme,
	InstalledApps,
	QuitSitesBehavior,
	SupportedLocale,
	UserPreferences,
} from '@/data/core';

const ALTERNATIVE_TERMINALS = SUPPORTED_TERMINALS.filter(
	( terminal ) => terminal !== DEFAULT_TERMINAL
);

function getDefaultTerminalLabel() {
	const platform = navigator.platform.toLowerCase();
	if ( platform.startsWith( 'mac' ) ) {
		return getTerminalName( DEFAULT_TERMINAL, 'darwin' );
	}
	if ( platform.startsWith( 'win' ) ) {
		return getTerminalName( DEFAULT_TERMINAL, 'win32' );
	}
	return __( 'System terminal' );
}

// Keep the saved app in the list if it has been uninstalled.
function appElements< TApp extends keyof InstalledApps >(
	apps: readonly TApp[],
	installedApps: InstalledApps | undefined,
	saved: TApp | typeof UNSET,
	defaultLabel: string,
	label: ( app: TApp ) => string
) {
	return [
		{ value: UNSET, label: defaultLabel },
		...apps
			.filter( ( app ) => ! installedApps || installedApps[ app ] || app === saved )
			.map( ( app ) => ( { value: app, label: label( app ) } ) ),
	];
}

const getColorSchemeElements = (): { value: ColorScheme; label: string }[] => [
	{ value: 'system', label: __( 'System' ) },
	{ value: 'light', label: __( 'Light' ) },
	{ value: 'dark', label: __( 'Dark' ) },
];

const getQuitSitesBehaviorElements = (): {
	value: QuitSitesBehavior | typeof UNSET;
	label: string;
}[] => [
	{ value: UNSET, label: __( 'Ask every time' ) },
	{ value: 'leave-running', label: __( 'Keep sites running' ) },
	{ value: 'stop-and-auto-start', label: __( 'Stop, restart on next launch' ) },
	{ value: 'stop', label: __( 'Stop sites' ) },
];

const LOCALE_ELEMENTS: { value: SupportedLocale; label: string }[] = Object.entries(
	supportedLocaleNames
).map( ( [ value, label ] ) => ( { value: value as SupportedLocale, label } ) );

function DefaultSiteDirectoryRow( {
	value,
	onSelect,
	onSave,
}: {
	value: string;
	onSelect?: () => void;
	onSave: ( directory: string ) => void;
} ) {
	const title = __( 'Default site folder' );
	const description = __( 'The folder where WordPress Studio creates new sites.' );
	const [ draft, setDraft ] = useState< string | null >( null );
	// Without a native folder picker (the browser), the path is typed in.
	if ( ! onSelect ) {
		const directory = draft?.trim();
		return (
			<SettingsRow title={ title } description={ description } stacked>
				<form
					className={ styles.pathForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( directory && directory !== value ) {
							onSave( directory );
						}
					} }
				>
					<Input
						aria-label={ title }
						value={ draft ?? value }
						onChange={ ( event ) => setDraft( event.target.value ) }
					/>
					<Button type="submit" disabled={ ! directory || directory === value }>
						{ __( 'Save' ) }
					</Button>
				</form>
			</SettingsRow>
		);
	}
	return (
		<SettingsRow title={ title } description={ description } stacked>
			<div className={ styles.pathForm }>
				<bdi className={ styles.folderPath }>{ value }</bdi>
				<Button onClick={ onSelect }>{ __( 'Choose folder…' ) }</Button>
			</div>
		</SettingsRow>
	);
}

// True when every interface preference and the panel layout are at their defaults.
function isDefaultInterface( saved: UserPreferences ) {
	return (
		! hasCustomPanelLayout() &&
		! saved.sidebarGroupOrder?.length &&
		Object.entries( INTERFACE_PREFERENCE_DEFAULTS ).every( ( [ key, value ] ) => {
			const current = saved[ key as keyof UserPreferences ] ?? value;
			if ( Array.isArray( value ) && Array.isArray( current ) ) {
				return (
					current.length === value.length && current.every( ( item, i ) => item === value[ i ] )
				);
			}
			return current === value;
		} )
	);
}

function PreferencesPanel( {
	data,
	installedApps,
	saveError,
	interfaceIsDefault,
	onDefaultSiteDirectorySelect,
	onChange,
	onResetInterface,
}: {
	data: PreferencesFormData;
	installedApps: InstalledApps | undefined;
	saveError: boolean;
	interfaceIsDefault: boolean;
	onDefaultSiteDirectorySelect?: () => void;
	onChange: ( update: Partial< PreferencesFormData > ) => void;
	onResetInterface: () => void;
} ) {
	const connector = useConnector();
	const locale = useUserLocale();
	const confirmationLabel = getSiteConfirmationSettingLabel();
	const labels = getAppSettingLabels();
	const showSiteConfirmations = data.agentAutoMode !== undefined;
	return (
		<div className={ styles.preferencesPanel }>
			<AccountSection />
			{ saveError ? (
				<div className={ styles.errorMessage }>
					{ __( 'An error occurred while saving settings. Please try again.' ) }
				</div>
			) : null }
			<SettingsGroup title={ __( 'System' ) }>
				{ connector.capabilities.localMachine && (
					<DefaultSiteDirectoryRow
						value={ data.defaultSiteDirectory }
						onSelect={ onDefaultSiteDirectorySelect }
						onSave={ ( defaultSiteDirectory ) => onChange( { defaultSiteDirectory } ) }
					/>
				) }
				<SettingsRow title={ __( 'Language' ) }>
					<SettingsSelect
						label={ __( 'Language' ) }
						value={ data.locale }
						options={ LOCALE_ELEMENTS }
						onChange={ ( locale ) => onChange( { locale } ) }
					/>
				</SettingsRow>
				{ connector.capabilities.checkpoints && <AutomaticCheckpointsRow /> }
				{ connector.capabilities.localMachine && (
					<>
						{ data.reprintPull !== undefined && (
							<SettingsRow
								title={ __( 'Pull with Reprint' ) }
								description={ __(
									'Pull WordPress.com sites with Reprint. Turn this off to pull from a Jetpack Backup instead.'
								) }
							>
								<SettingsToggle
									label={ __( 'Pull with Reprint' ) }
									checked={ data.reprintPull }
									onChange={ ( reprintPull ) => onChange( { reprintPull } ) }
								/>
							</SettingsRow>
						) }
						<SettingsRow
							title={ __( 'Help improve WordPress Studio' ) }
							description={
								<>
									{ __(
										'Share usage statistics about the features you use. When you’re signed in to WordPress.com, these statistics are linked to your account.'
									) }{ ' ' }
									<SettingsHelpLink docsLinksKey="docsTelemetry" />
								</>
							}
						>
							<SettingsToggle
								label={ __( 'Help improve WordPress Studio' ) }
								checked={ data.analyticsEnabled }
								onChange={ ( analyticsEnabled ) => onChange( { analyticsEnabled } ) }
							/>
						</SettingsRow>
					</>
				) }
			</SettingsGroup>
			{ connector.capabilities.localMachine && (
				<SettingsGroup title={ __( 'Default apps' ) }>
					<SettingsRow settingId="code-editor" title={ labels.codeEditor }>
						<SettingsSelect
							label={ labels.codeEditor }
							value={ data.editor }
							wrapLabel
							options={ appElements(
								SUPPORTED_EDITORS,
								installedApps,
								data.editor,
								__( 'Auto-detect' ),
								( editor ) => supportedEditorConfig[ editor ].label()
							) }
							onChange={ ( editor ) => onChange( { editor } ) }
						/>
					</SettingsRow>
					<SettingsRow settingId="browser" title={ labels.browser }>
						<SettingsSelect
							label={ labels.browser }
							value={ data.browser }
							wrapLabel
							options={ [
								{ value: UNSET, label: __( 'System default' ) },
								...SUPPORTED_BROWSERS.filter(
									( browser ) => installedApps?.[ browser ] || browser === data.browser
								)
									.map( ( browser ) => ( {
										value: browser,
										label: browserConfig[ browser ].name,
									} ) )
									.sort( ( a, b ) => a.label.localeCompare( b.label ) ),
							] }
							onChange={ ( browser ) => onChange( { browser } ) }
						/>
					</SettingsRow>
					<SettingsRow settingId="terminal" title={ labels.terminal }>
						<SettingsSelect
							label={ labels.terminal }
							value={ data.terminal === DEFAULT_TERMINAL ? UNSET : data.terminal }
							wrapLabel
							options={ appElements(
								ALTERNATIVE_TERMINALS,
								installedApps,
								data.terminal,
								getDefaultTerminalLabel(),
								( terminal ) => terminalConfig[ terminal ].name()
							) }
							onChange={ ( terminal ) => onChange( { terminal } ) }
						/>
					</SettingsRow>
				</SettingsGroup>
			) }
			<SettingsGroup title={ __( 'Starting and stopping sites' ) }>
				<SettingsRow title={ __( 'Start the site when you send a message' ) }>
					<SettingsToggle
						label={ __( 'Start the site when you send a message' ) }
						checked={ data.autoStartSiteOnChat }
						onChange={ ( autoStartSiteOnChat ) => onChange( { autoStartSiteOnChat } ) }
					/>
				</SettingsRow>
				<SettingsRow title={ __( 'Show chat when a site starts' ) }>
					<SettingsToggle
						label={ __( 'Show chat when a site starts' ) }
						checked={ data.openChatOnSiteStart }
						onChange={ ( openChatOnSiteStart ) => onChange( { openChatOnSiteStart } ) }
					/>
				</SettingsRow>
				{ connector.capabilities.localMachine && (
					<SettingsRow title={ __( 'When WordPress Studio quits' ) }>
						<SettingsSelect< QuitSitesBehavior | typeof UNSET >
							label={ __( 'When WordPress Studio quits' ) }
							value={ data.quitSitesBehavior }
							options={ getQuitSitesBehaviorElements() }
							onChange={ ( quitSitesBehavior ) => onChange( { quitSitesBehavior } ) }
						/>
					</SettingsRow>
				) }
			</SettingsGroup>

			<SettingsGroup title={ __( 'Chat' ) }>
				{ data.followUpBehavior !== undefined && (
					<SettingsRow
						settingId="follow-up-behavior"
						title={ __( 'While the agent is working' ) }
						description={ __( 'Queue a new task or steer the current one.' ) }
					>
						<SettingsSelect
							label={ __( 'While the agent is working' ) }
							value={ data.followUpBehavior }
							options={ [
								{ value: 'queue' as const, label: __( 'Queue' ) },
								{ value: 'steer' as const, label: __( 'Steer' ) },
							] }
							onChange={ ( followUpBehavior ) => onChange( { followUpBehavior } ) }
						/>
					</SettingsRow>
				) }
				{ data.autoSkipQuestions !== undefined && (
					<SettingsRow
						settingId="auto-skip-questions"
						title={ __( 'Automatically skip questions' ) }
						description={ __(
							'Use recommended answers after 30 seconds if you haven’t responded.'
						) }
					>
						<SettingsToggle
							label={ __( 'Automatically skip questions' ) }
							checked={ data.autoSkipQuestions }
							onChange={ ( autoSkipQuestions ) => onChange( { autoSkipQuestions } ) }
						/>
					</SettingsRow>
				) }
				<SettingsRow
					settingId="batch-notes"
					title={ __( 'Send annotations together' ) }
					description={ __( 'Annotations stay in the composer until you send them.' ) }
				>
					<SettingsToggle
						label={ __( 'Send annotations together' ) }
						checked={ data.batchAnnotations }
						onChange={ ( batchAnnotations ) => onChange( { batchAnnotations } ) }
					/>
				</SettingsRow>
				{ showSiteConfirmations && (
					<SettingsRow
						settingId="site-confirmations"
						title={ confirmationLabel }
						description={ __( 'Controls when WordPress Studio asks for approval.' ) }
					>
						<SettingsSelect
							label={ confirmationLabel }
							value={ data.agentAutoMode ? 'skip' : 'ask' }
							options={ ( [ 'ask', 'skip' ] as const ).map( ( value ) => {
								const {
									label,
									description,
									icon: Icon,
								} = getSiteConfirmationOption( value === 'skip' );
								return { value, label, description, icon: <Icon /> };
							} ) }
							onChange={ ( value ) => onChange( { agentAutoMode: value === 'skip' } ) }
						/>
					</SettingsRow>
				) }
				{ data.confirmChatArchive !== undefined && (
					<SettingsRow
						settingId="confirm-chat-archive"
						title={ __( 'Confirm before archiving chats' ) }
					>
						<SettingsToggle
							label={ __( 'Confirm before archiving chats' ) }
							checked={ data.confirmChatArchive }
							onChange={ ( confirmChatArchive ) => onChange( { confirmChatArchive } ) }
						/>
					</SettingsRow>
				) }
			</SettingsGroup>
			<SidebarSettings />
			<SettingsGroup title={ __( 'Interface' ) }>
				<SettingsRow
					title={ __( 'Hide WordPress admin bar by default' ) }
					description={ __( 'Change this for individual local sites in Browser options.' ) }
				>
					<SettingsToggle
						label={ __( 'Hide WordPress admin bar by default' ) }
						checked={ data.hideFrontendAdminBar }
						onChange={ ( hideFrontendAdminBar ) => onChange( { hideFrontendAdminBar } ) }
					/>
				</SettingsRow>
				<SettingsRow
					title={ __( 'Reset interface' ) }
					description={ __(
						'Restore default panel widths, theme, colors, and interface settings.'
					) }
				>
					<Button disabled={ interfaceIsDefault } onClick={ onResetInterface }>
						{ __( 'Reset interface' ) }
					</Button>
				</SettingsRow>
			</SettingsGroup>
			<StudioCliSection />
			<WapuuScore />
			<SettingsGroup title={ __( 'Help' ) }>
				<SettingsRow title={ __( 'Documentation' ) } showCopyLink={ false }>
					<Button
						onClick={ () =>
							void connector.openExternalUrl( getLocalizedLink( locale, 'docsStudio' ) )
						}
					>
						{ __( 'Open' ) }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				</SettingsRow>
				<SettingsRow title={ __( 'Report an issue on GitHub' ) } showCopyLink={ false }>
					<Button onClick={ () => void connector.openExternalUrl( REPORT_ISSUE_URL ) }>
						{ __( 'Report' ) }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</div>
	);
}

function usePreferencesForm() {
	const { data: saved, isError: loadFailed, refetch } = useUserPreferences();
	const savePreferences = useSaveUserPreferences();

	const [ data, setData ] = useState< PreferencesFormData | null >( null );
	useEffect( () => {
		if ( saved ) {
			setData( toPreferencesFormData( saved ) );
		}
	}, [ saved ] );

	// Settings save on change: reflect the update in the form state for
	// instant feedback, then persist it right away.
	const handleChange = useCallback(
		( update: Partial< PreferencesFormData > ) => {
			setData( ( prev ) => ( prev ? { ...prev, ...update } : prev ) );

			const patch = toPreferencesPatch( update );
			if ( Object.keys( patch ).length === 0 ) {
				return;
			}
			// Tag only the analytics toggle with its surface for Tracks.
			const withSource =
				'analyticsEnabled' in patch
					? { ...patch, source: { surface: 'settings' } as const }
					: patch;
			savePreferences.mutate( withSource, {
				onSuccess: async () => {
					if ( 'locale' in patch ) {
						// Translations are loaded once at bootstrap; the rest of the
						// app imports `__` from `@wordpress/i18n` directly and doesn't
						// subscribe to locale changes. Reload the window so every
						// string re-renders in the new language. The persister is
						// throttled (~1s), so drop the persisted cache first — the
						// next mount then refetches preferences from the main
						// process, which has the newly saved locale.
						await persister.removeClient();
						// Give the select popup a beat to finish closing — an
						// immediate reload freezes its exit animation mid-flight
						// and reads as lag.
						window.setTimeout( () => window.location.reload(), 250 );
					}
				},
				onError: () => {
					if ( saved ) {
						setData( toPreferencesFormData( saved ) );
					}
				},
			} );
		},
		[ saved, savePreferences ]
	);

	const resetInterface = useResetInterface();

	return {
		saved,
		data,
		handleChange,
		resetInterface: resetInterface.reset,
		saveError: savePreferences.isError || resetInterface.isError,
		loadFailed,
		retry: () => void refetch(),
	};
}

export function GeneralSettings() {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const { filters } = useSidebarView();
	const { data: sites } = useSites();
	const { data: installedApps } = useInstalledApps();
	const { saved, data, handleChange, resetInterface, saveError, loadFailed, retry } =
		usePreferencesForm();
	if ( ! data || ! saved ) {
		return <SettingsLoadState loadFailed={ loadFailed } onRetry={ retry } />;
	}
	const hasCustomSidebar =
		!! filters.sites || !! saved.sidebarSections?.some( ( section ) => !! filters[ section.id ] );
	const hasCustomSectionSorting = saved.sidebarSections?.some(
		( section ) =>
			( section.siteSort ?? saved.sidebarSiteSort ?? 'manual' ) !== 'manual' ||
			( section.chatSort ?? saved.sidebarChatSort ?? 'updated' ) !== 'updated'
	);
	const hasCustomPreview =
		preview &&
		( sites ?? [] ).some( ( site ) => {
			const open = preview.siteId === site.id ? preview.open : preview.openBySiteId[ site.id ];
			return (
				( open !== undefined && open !== !! site.running ) || preview.chatHiddenBySiteId[ site.id ]
			);
		} );
	const selectDefaultDirectory = async () => {
		const directory = await connector.selectDefaultSiteDirectory( data.defaultSiteDirectory );
		if ( directory ) {
			handleChange( { defaultSiteDirectory: directory } );
		}
	};
	return (
		<PreferencesPanel
			data={ data }
			installedApps={ installedApps }
			saveError={ saveError }
			interfaceIsDefault={
				! hasCustomPreview &&
				! hasCustomSidebar &&
				! hasCustomSectionSorting &&
				isDefaultInterface( saved )
			}
			onResetInterface={ resetInterface }
			onDefaultSiteDirectorySelect={
				connector.capabilities.nativeFolderPicker ? () => void selectDefaultDirectory() : undefined
			}
			onChange={ handleChange }
		/>
	);
}

export function AppearanceSettings() {
	const { saved, data, handleChange, saveError, loadFailed, retry } = usePreferencesForm();
	const savePreferences = useSaveUserPreferences();
	const resetAppearance = useResetAppearance();
	if ( ! data || ! saved ) {
		return <SettingsLoadState loadFailed={ loadFailed } onRetry={ retry } />;
	}
	const tint = getColorTint( saved );
	const { resetAppearance: resetLabel } = getAppSettingLabels();
	return (
		<div className={ styles.preferencesPanel }>
			{ saveError || savePreferences.isError || resetAppearance.isError ? (
				<div className={ styles.errorMessage }>
					{ __( 'An error occurred while saving settings. Please try again.' ) }
				</div>
			) : null }
			<SettingsGroup title={ __( 'Theme' ) }>
				<SettingsRow title={ __( 'Interface theme' ) }>
					<SettingsSelect
						label={ __( 'Interface theme' ) }
						value={ data.colorScheme }
						options={ getColorSchemeElements() }
						onChange={ ( colorScheme ) => handleChange( { colorScheme } ) }
					/>
				</SettingsRow>
				<ColorTintSettings tint={ tint } onCommit={ savePreferences.mutateAsync } />
				<SettingsRow
					title={ resetLabel }
					description={ __( 'Reset the theme, accent color, intensity, and contrast.' ) }
				>
					<Button
						disabled={ isDefaultColorTint( tint ) && data.colorScheme === 'system' }
						onClick={ resetAppearance.reset }
					>
						{ resetLabel }
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</div>
	);
}

export function InstructionsSettings( { onManageSite }: { onManageSite?: () => void } ) {
	const { data: enabled } = useAgentInstructionsEnabled();
	const setEnabled = useSetAgentInstructionsEnabled();
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup title={ __( 'Across all sites' ) }>
				<SettingsRow
					title={ __( 'Use custom instructions' ) }
					description={ __( 'Apply your guidance to new chats across all sites.' ) }
					additionalContent={
						onManageSite ? (
							<SettingsSectionLink onClick={ onManageSite }>
								{ __( 'Manage instructions for this site' ) }
							</SettingsSectionLink>
						) : null
					}
					error={ setEnabled.error?.message }
				>
					<SettingsToggle
						label={ __( 'Use custom instructions' ) }
						checked={ enabled ?? true }
						disabled={ enabled === undefined }
						onChange={ ( value ) => setEnabled.mutate( value ) }
					/>
				</SettingsRow>
				<InstructionsEditor />
			</SettingsGroup>
		</div>
	);
}

export { ProvidersPanel } from './providers-panel';
export { KeyboardPanel } from './keyboard-panel';
export { ExternalAppsPanel } from './mcp-panel';
export { SharingPanel } from './sharing-panel';
export { SkillsPanel } from './skills-panel';
export { UsagePanel } from './usage-panel';
