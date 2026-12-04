import { getProvider, type ProviderId } from '@studio/providers';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import {
	AlertDialog,
	Button,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	IconButton,
	Dialog,
	DialogContent,
	DialogPanel,
	DialogTitle,
	PanelHeader,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	MarqueeLabel,
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsScopeLabel,
	TabsSidebar,
	TabsTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { ChevronLeftIcon, SearchIcon, XIcon } from '@studio/ds/icons';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut, isKeyboardEvent } from '@wordpress/keycodes';
import { clsx } from 'clsx';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { setProviderIntent } from '@/data/account-analytics';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useConnectProvider, useSpacefastConnection } from '@/data/queries/use-ai-settings';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useSessions } from '@/data/queries/use-sessions';
import { useSites } from '@/data/queries/use-sites';
import {
	getSections,
	isSiteSection,
	resolveSettingsLink,
	searchSettings,
} from '@/data/settings-sections';
import { ProviderConnectDialog, SpacefastConnectDialog } from '@/features/account';
import { pendingComposerDraftSlot } from '@/features/composer';
import {
	ProvidersPanel,
	AppearanceSettings,
	ExternalAppsPanel,
	GeneralSettings,
	InstructionsSettings,
	KeyboardPanel,
	SharingPanel,
	SkillsPanel,
	UsagePanel,
} from '@/features/settings/settings-view';
import { ProviderLogo } from '@/features/settings/settings-view/provider-logo';
import { SiteSettingsForm } from '@/features/settings/site-settings-view';
import { readLastVisited } from '@/features/sidebar';
import { ProviderSignInContext, SettingsDialogContext, SettingsLinkContext } from './context';
import { SiteAgentFiles } from './site-agent-files';
import { SiteSkillsLibrary } from './site-skills-library';
import styles from './style.module.css';
import type { SiteSettingsSectionId } from './context';
import type { SkillDraft } from '@/data/core';
import type { SearchResult, SettingsScope, SettingsSectionId } from '@/data/settings-sections';
import type { SpacefastConnectControl } from '@/features/settings/settings-view/spacefast-provider-row';

function ProviderSignIn( {
	provider,
	method,
	onClose,
	onConnected,
}: {
	provider: ProviderId;
	method: string;
	onClose: () => void;
	onConnected?: () => void;
} ) {
	const { mutate, cancel, pending, isPending, error, confirmBrowserOpened } = useConnectProvider(
		provider,
		{ openBrowser: false, waitForBrowser: true }
	);
	const start = useCallback(
		() =>
			mutate(
				{ method },
				{
					onSuccess: () => {
						onClose();
						onConnected?.();
					},
				}
			),
		[ method, mutate, onClose, onConnected ]
	);
	useEffect( () => {
		start();
		return cancel;
	}, [ start, cancel ] );
	const names: Partial< Record< ProviderId, string > > = {
		openai: 'ChatGPT',
		xai: 'Grok',
		'github-copilot': 'GitHub',
	};
	return (
		<ProviderConnectDialog
			open
			explicitCancel
			icon={ <ProviderLogo provider={ provider } /> }
			provider={ provider }
			service={ names[ provider ] ?? getProvider( provider ).label }
			pending={ pending }
			isPending={ isPending }
			error={ error?.message }
			onRetry={ start }
			onClose={ onClose }
			onBrowserOpened={ confirmBrowserOpened }
		/>
	);
}

const SITE_FORM_SECTIONS: SettingsSectionId[] = [ 'site', 'debugging', 'php' ];

function StudioSection( {
	id,
	onNavigate,
	onClose,
	hasSite,
	spacefast,
	onCreateSkillInChat,
}: {
	id: SettingsSectionId;
	onNavigate: ( section: SettingsSectionId ) => void;
	onClose: () => void;
	hasSite: boolean;
	spacefast: SpacefastConnectControl;
	onCreateSkillInChat?: ( draft: SkillDraft ) => void;
} ) {
	switch ( id ) {
		case 'appearance':
			return <AppearanceSettings />;
		case 'sharing':
			return <SharingPanel />;
		case 'providers':
			return (
				<ProvidersPanel
					onManageCredits={ () => onNavigate( 'usage' ) }
					onResumeTour={ onClose }
					spacefast={ spacefast }
				/>
			);
		case 'mcp':
			return <ExternalAppsPanel />;
		case 'usage':
			return <UsagePanel />;
		case 'skills':
			return (
				<SkillsPanel
					onManageSite={ hasSite ? () => onNavigate( 'site-skills' ) : undefined }
					onCreateInChat={ onCreateSkillInChat }
				/>
			);
		case 'instructions':
			return (
				<InstructionsSettings
					onManageSite={ hasSite ? () => onNavigate( 'site-instructions' ) : undefined }
				/>
			);
		case 'keyboard':
			return <KeyboardPanel />;
		default:
			return <GeneralSettings />;
	}
}

// The route's site, or the last one visited.
function useCurrentSiteId( requested?: string ) {
	const params = useParams( { strict: false } ) as { sessionId?: string; siteId?: string };
	const { data: sites, isPending } = useSites();
	const { data: sessions } = useSessions();
	const session = sessions?.find( ( candidate ) => candidate.id === params.sessionId );
	const siteId =
		requested ??
		params.siteId ??
		findAiSessionOwnerSite( sites, session )?.id ??
		readLastVisited()?.siteId;
	return { site: sites?.find( ( site ) => site.id === siteId ) ?? sites?.[ 0 ], isPending };
}

// A setting or group, by its link id or title.
function findRow( root: HTMLElement, target: string ) {
	const section = [ ...root.querySelectorAll< HTMLElement >( '[data-settings-target]' ) ].find(
		( entry ) => entry.dataset.settingsTarget === target
	);
	return (
		section ??
		[ ...root.querySelectorAll< HTMLElement >( '[data-settings-row]' ) ].find(
			( row ) =>
				row.dataset.settingId === target ||
				row.querySelector( '[data-slot="field-label"]' )?.textContent?.trim() === target
		)
	);
}

function focusControl( row: HTMLElement ) {
	const control =
		row.querySelector< HTMLElement >(
			'input:not(:disabled):not([type="hidden"]):not([aria-hidden="true"]), textarea:not(:disabled), [role="switch"]:not([data-disabled]), [role="combobox"]:not(:disabled)'
		) ?? row.querySelector< HTMLElement >( '[data-settings-control] button:not(:disabled)' );
	control?.focus( { preventScroll: true } );
	if ( control instanceof HTMLInputElement ) {
		control.select();
	}
}

/**
 * Studio and site settings in one dialog, opened over the current screen by the
 * `settings` search param (`?settings=php`). `settingsSite` picks a site other
 * than the current one, and `settingsFocus` a setting, by link id or title.
 */
export function SettingsDialog() {
	const navigate = useNavigate();
	const connector = useConnector();
	const { settings, settingsSite, settingsFocus } = useSearch( { strict: false } ) as {
		settings?: SettingsSectionId;
		settingsSite?: string;
		settingsFocus?: string;
	};
	const user = useAuthUser();
	const signedIn = ! user.isSuccess || !! user.data;
	// Kept while the dialog animates closed.
	const [ shown, setShown ] = useState< SettingsSectionId >( settings ?? 'general' );
	if ( settings && settings !== shown ) {
		setShown( settings );
	}
	const { site, isPending: sitePending } = useCurrentSiteId( settingsSite );
	const { localMachine, loopbackSignIn, globalSkills } = connector.capabilities;
	const linkedSection =
		settings === 'ai' || ( settings === 'mcp' && ! localMachine )
			? 'providers'
			: settings === 'providers' &&
			  localMachine &&
			  settingsFocus &&
			  resolveSettingsLink( settingsFocus ) === 'mcp'
			? 'mcp'
			: undefined;
	const requested =
		linkedSection ??
		( shown === 'ai' || ( shown === 'mcp' && ! localMachine ) || ( shown === 'usage' && ! signedIn )
			? 'providers'
			: shown );
	const scope: SettingsScope =
		isSiteSection( requested ) && ( site || sitePending ) ? 'site' : 'studio';
	const section = scope === 'site' || ! isSiteSection( requested ) ? requested : 'general';
	const [ siteSection, setSiteSection ] = useState< SettingsSectionId >( 'site' );
	if ( scope === 'site' && section !== siteSection ) {
		setSiteSection( section );
	}
	// The form stays on its last section while a skills or instructions section shows.
	const [ formSection, setFormSection ] = useState< SiteSettingsSectionId >( 'site' );
	if ( SITE_FORM_SECTIONS.includes( siteSection ) && siteSection !== formSection ) {
		setFormSection( siteSection as SiteSettingsSectionId );
	}
	const [ history, setHistory ] = useState( { entries: [] as SettingsSectionId[], index: -1 } );
	const [ query, setQuery ] = useState( '' );
	// The setting to reveal, by link id or title.
	const [ target, setTarget ] = useState< string | null >( null );
	const [ dirty, setDirty ] = useState( false );
	const [ confirmingDiscard, setConfirmingDiscard ] = useState( false );
	const [ showingSpacefast, setShowingSpacefast ] = useState( false );
	const restoreProviderFocus = useRef< ProviderId | null >( null );
	const [ providerSignIn, setProviderSignIn ] = useState< {
		provider: ProviderId;
		method: string;
		onConnected?: () => void;
	} | null >( null );
	const closeProviderSignIn = useCallback( () => setProviderSignIn( null ), [] );
	const providerSignInOpen = !! settings && section === 'providers' && providerSignIn !== null;
	if ( providerSignIn && ! providerSignInOpen ) setProviderSignIn( null );
	const spacefast = useSpacefastConnection( () => setShowingSpacefast( false ) );
	const spacefastOpen = !! settings && section === 'providers' && showingSpacefast;
	const connectionOpen = spacefastOpen || providerSignInOpen;
	if ( showingSpacefast && ! spacefastOpen ) {
		setShowingSpacefast( false );
	}
	const discardCancelRef = useRef< HTMLButtonElement >( null );
	const [ actions, setActions ] = useState< HTMLElement | null >( null );
	const [ content, setContent ] = useState< HTMLDivElement | null >( null );
	const pendingExit = useRef< ( () => void ) | null >( null );
	const panelId = useId();

	// Each opening starts fresh.
	useEffect( () => {
		if ( settings !== 'ai' && settings !== 'providers' ) setProviderIntent( connector );
		if ( ! settings ) {
			setHistory( { entries: [], index: -1 } );
			setQuery( '' );
			setTarget( null );
			pendingExit.current = null;
		}
	}, [ settings, connector ] );

	// A link's setting leaves the URL once taken, so following it again reveals it again.
	useEffect( () => {
		if ( settingsFocus || linkedSection ) {
			setQuery( '' );
			setTarget( settingsFocus ?? null );
			void navigate( {
				to: '.',
				state: true,
				search: ( { settingsFocus: _focus, ...rest }: Record< string, unknown > ) => ( {
					...rest,
					...( linkedSection ? { settings: linkedSection } : {} ),
				} ),
				replace: true,
			} );
		}
	}, [ settings, settingsFocus, linkedSection, navigate ] );

	// Every section shown joins the history, unless Back or Forward led there.
	useEffect( () => {
		if ( settings ) {
			setHistory( ( current ) =>
				current.entries[ current.index ] === section
					? current
					: {
							entries: [ ...current.entries.slice( 0, current.index + 1 ), section ],
							index: current.index + 1,
					  }
			);
		}
	}, [ settings, section ] );

	const go = ( next: SettingsSectionId ) => {
		setTarget( null );
		void navigate( {
			to: '.',
			state: true,
			search: ( { settingsFocus: _focus, ...previous }: Record< string, unknown > ) => ( {
				...previous,
				settings: next,
			} ),
			replace: true,
		} );
	};

	const traverse = ( step: -1 | 1 ) => {
		const index = history.index + step;
		const next = history.entries[ index ];
		if ( next ) {
			setHistory( { ...history, index } );
			go( next );
		}
	};

	const closeNow = () => {
		void navigate( {
			to: '.',
			state: true,
			search: ( {
				settings: _section,
				settingsSite: _site,
				settingsFocus: _focus,
				...rest
			}: Record< string, unknown > ) => rest,
			replace: true,
		} );
	};

	// Keep the form mounted while confirming so cancellation preserves its draft.
	const close = () => {
		if ( dirty ) {
			setConfirmingDiscard( true );
			return;
		}
		closeNow();
	};

	const settle = useCallback( () => {
		const exit = pendingExit.current;
		pendingExit.current = null;
		exit?.();
	}, [] );

	useLayoutEffect( () => {
		content?.scrollTo?.( { top: 0, behavior: 'instant' } );
	}, [ content, section ] );

	useEffect( () => {
		if ( connectionOpen || ! restoreProviderFocus.current ) {
			return;
		}
		if ( ! settings || section !== 'providers' ) {
			restoreProviderFocus.current = null;
		} else if ( content ) {
			const frame = requestAnimationFrame( () => {
				const row = findRow( content, `${ restoreProviderFocus.current }-provider` );
				if ( row ) {
					row.scrollIntoView?.( { block: 'nearest' } );
					focusControl( row );
				}
				restoreProviderFocus.current = null;
			} );
			return () => cancelAnimationFrame( frame );
		}
	}, [ content, section, settings, connectionOpen ] );

	// Reveals and focuses the setting a link or search result points at.
	useEffect( () => {
		const root = content;
		if ( ! target || ! root || connectionOpen ) {
			return;
		}
		let row: HTMLElement | undefined;
		let frame = 0;
		const reveal = () => {
			row = findRow( root, target );
			if ( ! row ) {
				return;
			}
			observer.disconnect();
			if ( row.matches( '[data-settings-target]' ) ) {
				row.scrollIntoView?.( { block: 'start' } );
				return;
			}
			row.scrollIntoView?.( { block: 'center' } );
			row.setAttribute( 'data-settings-match', '' );
			frame = requestAnimationFrame( () => row && focusControl( row ) );
		};
		const observer = new MutationObserver( reveal );
		observer.observe( root, { childList: true, subtree: true } );
		reveal();
		const timeout = setTimeout( () => {
			observer.disconnect();
			if ( ! row ) {
				toast.info( __( 'This setting is not available on this device' ) );
			}
			setTarget( null );
		}, 3000 );
		return () => {
			clearTimeout( timeout );
			cancelAnimationFrame( frame );
			observer.disconnect();
			row?.removeAttribute( 'data-settings-match' );
		};
	}, [ target, section, content, connectionOpen ] );

	// Leaves Settings for a new chat on the site, with the command and what the user typed
	// so far as the draft: the agent asks the rest and saves the skill.
	const createSkillInChat = site
		? ( draft: SkillDraft ) => {
				const request = [ draft.name.trim(), draft.description.trim() ]
					.filter( Boolean )
					.join( ': ' );
				pendingComposerDraftSlot.set( {
					draftKey: `site:${ site.id }`,
					text: `/create-skill ${ request }`,
				} );
				void navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
		  }
		: undefined;

	const results = searchSettings( query, scope, {
		hasSite: !! site,
		signedIn,
		localMachine,
		loopbackSignIn,
		globalSkills,
	} );
	const searching = !! query.trim();
	const open = ( result: SearchResult ) => {
		go( result.section.id );
		if ( result.setting ) {
			setTarget( result.setting.id ?? result.setting.title );
		}
	};
	const sections = getSections( scope, { signedIn, localMachine, loopbackSignIn, globalSkills } );
	const current = sections.find( ( entry ) => entry.id === section ) ?? sections[ 0 ];

	const settingsDialog = (
		<Dialog
			replaceable
			open={ !! settings && ! connectionOpen }
			onOpenChange={ ( isOpen ) => ! isOpen && close() }
		>
			<DialogContent
				className={ confirmingDiscard ? styles.confirmingDiscard : undefined }
				layout="settings"
				finalFocus={ connectionOpen ? false : undefined }
				motion={ connectionOpen ? 'none' : 'default' }
				onInputCapture={ () => {
					pendingExit.current = null;
				} }
				onKeyDown={ ( event ) => {
					const step = isKeyboardEvent.primary( event.nativeEvent, '[' )
						? -1
						: isKeyboardEvent.primary( event.nativeEvent, ']' )
						? 1
						: 0;
					if ( step ) {
						event.preventDefault();
						traverse( step );
					}
				} }
			>
				<DialogTitle render={ <VisuallyHidden /> }>{ __( 'Settings' ) }</DialogTitle>
				<Tabs
					layout="sidebar"
					value={ searching ? null : section }
					onValueChange={ ( next: SettingsSectionId ) => go( next ) }
				>
					<TabsSidebar>
						<Tabs
							value={ scope }
							onValueChange={ ( next: SettingsScope ) =>
								go( next === 'site' ? siteSection : 'general' )
							}
						>
							<TabsList
								variant="scope"
								aria-label={ __( 'Settings scope' ) }
								className={ styles.scopes }
							>
								<TabsTrigger value="studio">{ __( 'App' ) }</TabsTrigger>
								<TabsTrigger value="site" disabled={ ! site }>
									{ __( 'Site' ) }
								</TabsTrigger>
								<TabsScopeIndicator />
							</TabsList>
						</Tabs>
						<InputGroup className={ styles.search }>
							<InputGroupInput
								placeholder={ __( 'Search' ) }
								aria-label={ __( 'Search settings' ) }
								value={ query }
								onChange={ ( event ) => setQuery( event.target.value ) }
								onKeyDown={ ( event ) => {
									if ( event.key === 'Escape' && query ) {
										event.stopPropagation();
										setQuery( '' );
									} else if ( event.key === 'Enter' && results[ 0 ] ) {
										event.preventDefault();
										open( results[ 0 ] );
									}
								} }
							/>
							<InputGroupAddon>
								<SearchIcon />
							</InputGroupAddon>
							{ query ? (
								<InputGroupAddon align="inline-end">
									<IconButton
										size="compact"
										icon={ <XIcon /> }
										label={ __( 'Clear search' ) }
										onClick={ () => setQuery( '' ) }
									/>
								</InputGroupAddon>
							) : null }
						</InputGroup>
						{ ! searching ? (
							<TabsList variant="sidebar" aria-label={ __( 'Settings sections' ) }>
								{ sections.map( ( entry ) => (
									<TabsTrigger key={ entry.id } value={ entry.id } aria-controls={ panelId }>
										<entry.icon />
										<MarqueeLabel>{ entry.label }</MarqueeLabel>
									</TabsTrigger>
								) ) }
							</TabsList>
						) : results.length ? (
							<Tabs
								orientation="vertical"
								value={ null }
								onValueChange={ ( index: number ) => open( results[ index ] ) }
							>
								<TabsList variant="sidebar" aria-label={ __( 'Matching settings' ) }>
									{ results.map( ( item, index ) => (
										<TabsTrigger
											key={ `${ item.scope }-${ item.section.id }-${
												item.setting?.id ?? item.setting?.title ?? ''
											}` }
											value={ index }
											highlighted={ index === 0 }
											aria-label={ item.setting?.title ?? item.section.label }
											aria-description={
												item.scope === 'site'
													? __( 'Site settings' )
													: __( 'WordPress Studio settings' )
											}
										>
											<item.section.icon />
											<MarqueeLabel>{ item.setting?.title ?? item.section.label }</MarqueeLabel>
											<TabsScopeLabel>
												{ item.scope === 'site' ? __( 'Site' ) : __( 'App' ) }
											</TabsScopeLabel>
										</TabsTrigger>
									) ) }
								</TabsList>
							</Tabs>
						) : (
							<p role="status" className={ styles.empty }>
								{ __( 'No settings found.' ) }
							</p>
						) }
					</TabsSidebar>
					<DialogPanel
						className={ styles.content }
						id={ panelId }
						role="tabpanel"
						aria-label={ current.label }
						scrollRef={ setContent }
						header={
							<PanelHeader
								leading={
									<IconButton
										variant="segmented"
										icon={ <ChevronLeftIcon /> }
										label={ __( 'Back in settings' ) }
										shortcut={ {
											displayShortcut: displayShortcut.primary( '[' ),
											ariaKeyShortcut: ariaKeyShortcut.primary( '[' ),
										} }
										disabled={ history.index < 1 }
										onClick={ () => traverse( -1 ) }
									/>
								}
								title={ current.label }
								actions={ <div ref={ setActions } className={ styles.actions } /> }
								onClose={ close }
								closeLabel={ __( 'Close settings' ) }
							/>
						}
					>
						<SettingsDialogContext.Provider value={ { actions, setDirty, settle } }>
							{ scope === 'studio' ? (
								<SettingsLinkContext.Provider value>
									<ProviderSignInContext.Provider
										value={ ( provider, method, onConnected ) => {
											restoreProviderFocus.current = provider;
											setProviderSignIn( { provider, method, onConnected } );
										} }
									>
										<StudioSection
											id={ section }
											onClose={ close }
											onNavigate={ go }
											hasSite={ !! site }
											onCreateSkillInChat={ createSkillInChat }
											spacefast={ {
												isPending: spacefast.isPending,
												onConnect: () => {
													restoreProviderFocus.current = 'spacefast';
													setShowingSpacefast( true );
													spacefast.start();
												},
											} }
										/>
									</ProviderSignInContext.Provider>
								</SettingsLinkContext.Provider>
							) : null }
							{ site ? (
								<>
									{ scope === 'site' && section === 'site-skills' ? (
										<SiteSkillsLibrary
											key={ site.id }
											site={ site }
											onManageAll={ () => go( 'skills' ) }
											onCreateInChat={ createSkillInChat }
										/>
									) : null }
									{ scope === 'site' && section === 'site-instructions' ? (
										<SiteAgentFiles
											key={ site.id }
											site={ site }
											onManageAll={ () => go( 'instructions' ) }
										/>
									) : null }
									<div
										className={ clsx(
											( scope !== 'site' || ! SITE_FORM_SECTIONS.includes( section ) ) &&
												styles.hidden
										) }
									>
										<SiteSettingsForm
											key={ site.id }
											site={ site }
											section={ formSection }
											active={ scope === 'site' && SITE_FORM_SECTIONS.includes( section ) }
										/>
									</div>
								</>
							) : null }
						</SettingsDialogContext.Provider>
					</DialogPanel>
				</Tabs>
			</DialogContent>

			<AlertDialog open={ confirmingDiscard } onOpenChange={ setConfirmingDiscard }>
				<DialogContent
					layout="confirmation"
					showCloseButton={ false }
					initialFocus={ discardCancelRef }
				>
					<DialogHeader>
						<DialogTitle>{ __( 'Discard changes?' ) }</DialogTitle>
						<DialogDescription>{ __( 'Your unsaved changes will be lost.' ) }</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button ref={ discardCancelRef } onClick={ () => setConfirmingDiscard( false ) }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							variant="destructive"
							onClick={ () => {
								setConfirmingDiscard( false );
								setDirty( false );
								closeNow();
							} }
						>
							{ __( 'Discard changes' ) }
						</Button>
					</DialogFooter>
				</DialogContent>
			</AlertDialog>
		</Dialog>
	);

	return (
		<>
			{ settingsDialog }
			{ providerSignInOpen && providerSignIn && (
				<ProviderSignIn { ...providerSignIn } onClose={ closeProviderSignIn } />
			) }
			<SpacefastConnectDialog
				open={ spacefastOpen }
				icon={ <ProviderLogo provider="spacefast" /> }
				pending={ spacefast.pending }
				isPending={ spacefast.isPending }
				error={ spacefast.error?.message }
				onRetry={ spacefast.start }
				onClose={ () => setShowingSpacefast( false ) }
			/>
		</>
	);
}
