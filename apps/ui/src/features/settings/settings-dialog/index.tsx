import { DiscardChangesDialog } from '@/features/dialogs';
import type { ProviderId } from '@studio/providers';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import {
	CommandList,
	getActiveCommand,
	handleCommandKey,
	IconButton,
	Dialog,
	DialogBackButton,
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
import { useMediaQuery } from '@studio/ds/hooks';
import { SearchIcon, XIcon } from '@studio/ds/icons';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut, isKeyboardEvent } from '@wordpress/keycodes';
import { clsx } from 'clsx';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { setProviderIntent } from '@/data/account-analytics';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	hasAiProviderChoice,
	useAiSettings,
	useSpacefastConnection,
} from '@/data/queries/use-ai-settings';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useSessions } from '@/data/queries/use-sessions';
import { useSites } from '@/data/queries/use-sites';
import {
	findSettingId,
	getListedSection,
	getSections,
	isSiteSection,
	resolveSettingsLink,
	searchSettings,
} from '@/data/settings-sections';
import { SpacefastConnectDialog } from '@/features/account';
import { pendingComposerDraftSlot } from '@/features/composer';
import {
	ProvidersPanel,
	AppearanceSettings,
	BotsSettings,
	ExternalAppsPanel,
	GeneralSettings,
	InstructionsSettings,
	KeyboardPanel,
	SharingPanel,
	SkillsPanel,
	UsagePanel,
} from '@/features/settings/settings-view';
import { SiteSettingsForm } from '@/features/settings/site-settings-view';
import { readLastVisited } from '@/features/sidebar';
import { isImeComposing } from '@/lib/keyboard';
import { ProviderSignIn } from '../provider-sign-in';
import { ProviderSignInContext, SettingsDialogContext, SettingsLinkContext } from './context';
import { SiteAgentFiles } from './site-agent-files';
import { SiteCheckpoints } from './site-checkpoints';
import { SiteConnections } from './site-connections';
import { SiteSkillsLibrary } from './site-skills-library';
import styles from './style.module.css';
import type { SiteSettingsSectionId } from './context';
import type { SkillDraft } from '@/data/core';
import type { SettingsScope, SettingsSectionId } from '@/data/settings-sections';
import type { SpacefastConnectControl } from '@/features/settings/settings-view/spacefast-provider-row';

const SITE_FORM_SECTIONS: SettingsSectionId[] = [ 'site', 'development' ];

function StudioSection( {
	id,
	onNavigate,
	onClose,
	hasSite,
	bots,
	spacefast,
	onCreateSkillInChat,
}: {
	id: SettingsSectionId;
	onNavigate: ( section: SettingsSectionId ) => void;
	onClose: () => void;
	hasSite: boolean;
	bots: boolean;
	spacefast: SpacefastConnectControl;
	onCreateSkillInChat?: ( draft: SkillDraft ) => void;
} ) {
	if (
		bots &&
		( id === 'bots' || id === 'automations' || id === 'skills' || id === 'instructions' )
	) {
		return (
			<BotsSettings
				tab={ id }
				onTabChange={ onNavigate }
				hasSite={ hasSite }
				onCreateSkillInChat={ onCreateSkillInChat }
			/>
		);
	}
	switch ( id ) {
		case 'appearance':
			return <AppearanceSettings />;
		case 'sharing':
			return <SharingPanel />;
		case 'providers':
		case 'hosting':
			return (
				<ProvidersPanel
					section={ id }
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
function useCurrentSiteId( requested?: string, exact = false ) {
	const params = useParams( { strict: false } ) as { sessionId?: string; siteId?: string };
	const { data: sites, isPending } = useSites();
	const { data: sessions } = useSessions();
	const session = sessions?.find( ( candidate ) => candidate.id === params.sessionId );
	const siteId =
		requested ??
		params.siteId ??
		findAiSessionOwnerSite( sites, session )?.id ??
		readLastVisited()?.siteId;
	const match = sites?.find( ( site ) => site.id === ( exact ? requested : siteId ) );
	return { site: match ?? ( exact ? undefined : sites?.[ 0 ] ), isPending };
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
			'input:not(:disabled):not([type="hidden"]):not([aria-hidden="true"]):not([type="radio"]:not(:checked)), textarea:not(:disabled), [role="switch"]:not([data-disabled]), [role="combobox"]:not(:disabled)'
		) ?? row.querySelector< HTMLElement >( '[data-settings-control] button:not(:disabled)' );
	control?.focus( { preventScroll: true } );
	if ( control instanceof HTMLInputElement ) {
		control.select();
	}
}

/**
 * Studio and site settings in one dialog, opened over the current screen by the
 * `settings` search param (`?settings=development`). `settingsSite` picks a site other
 * than the current one, and `settingsFocus` a setting, by link id or title.
 */
export function SettingsDialog() {
	const navigate = useNavigate();
	const connector = useConnector();
	const { settings, settingsSite, settingsFocus, settingsPortRecovery } = useSearch( {
		strict: false,
	} ) as {
		settings?: SettingsSectionId;
		settingsSite?: string;
		settingsFocus?: string;
		settingsPortRecovery?: number | true;
	};
	const user = useAuthUser();
	const signedIn = ! user.isSuccess || !! user.data;
	const { data: aiSettings } = useAiSettings();
	const { data: preferences } = useUserPreferences();
	// Kept while the dialog animates closed.
	const [ shown, setShown ] = useState< SettingsSectionId >( settings ?? 'general' );
	if ( settings && settings !== shown ) {
		setShown( settings );
	}
	const { site, isPending: sitePending } = useCurrentSiteId(
		settingsSite,
		!! settingsPortRecovery
	);
	const { localMachine, loopbackSignIn, globalSkills, checkpoints } = connector.capabilities;
	const focusId =
		settingsFocus === 'automatic-updates'
			? 'wordpress-version'
			: settingsFocus && ( findSettingId( settingsFocus ) ?? settingsFocus );
	const providerTarget =
		focusId && ( settings === 'providers' || settings === 'ai' )
			? resolveSettingsLink( focusId )
			: undefined;
	const linkedSection =
		providerTarget === 'hosting' || ( providerTarget === 'mcp' && localMachine )
			? providerTarget
			: settings === 'ai' || ( settings === 'mcp' && ! localMachine )
			? 'providers'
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
	const [ highlightedResult, setHighlightedResult ] = useState< string >();
	const [ searchAnnouncement, setSearchAnnouncement ] = useState( '' );
	const narrow = useMediaQuery( '(max-width: 600px)' );
	const [ showNavigation, setShowNavigation ] = useState( false );
	const navigationVisible = ! narrow || showNavigation;
	const panelVisible = ! narrow || ! showNavigation;
	const searchInput = useRef< HTMLInputElement >( null );
	const panelTitle = useRef< HTMLSpanElement >( null );
	// The setting to reveal, by link id or title.
	const [ target, setTarget ] = useState< { id: string; focus: boolean } | null >( null );
	const [ siteDirty, setSiteDirty ] = useState( false );
	const [ skillDirty, setSkillDirty ] = useState( false );
	const [ discardExit, setDiscardExit ] = useState< ( () => void ) | null >( null );
	const [ showingSpacefast, setShowingSpacefast ] = useState( false );
	const restoreProviderFocus = useRef< string | null >( null );
	const [ providerSignIn, setProviderSignIn ] = useState< {
		provider: ProviderId;
		method: string;
		onConnected?: () => void;
	} | null >( null );
	const closeProviderSignIn = useCallback( () => setProviderSignIn( null ), [ setProviderSignIn ] );
	const providerSection = section === 'providers' || section === 'hosting';
	const providerSignInOpen = !! settings && providerSection && providerSignIn !== null;
	if ( providerSignIn && ! providerSignInOpen ) setProviderSignIn( null );
	const spacefast = useSpacefastConnection( () => setShowingSpacefast( false ) );
	const spacefastOpen = !! settings && section === 'hosting' && showingSpacefast;
	const connectionOpen = spacefastOpen || providerSignInOpen;
	const nestedProviderSignIn =
		providerSignIn?.provider === 'github-copilot' ||
		providerSignIn?.method === 'grok' ||
		providerSignIn?.method === 'chatgpt';
	const hideSettings = providerSignInOpen && ! nestedProviderSignIn;
	if ( showingSpacefast && ! spacefastOpen ) {
		setShowingSpacefast( false );
	}
	const [ actions, setActions ] = useState< HTMLElement | null >( null );
	const [ content, setContent ] = useState< HTMLDivElement | null >( null );
	const pendingExit = useRef< ( () => void ) | null >( null );
	const panelId = useId();
	const searchResultsId = useId();
	const settingsOpen = !! settings;

	useLayoutEffect( () => {
		if ( narrow && settingsOpen ) {
			( showNavigation ? searchInput.current : panelTitle.current )?.focus();
		}
	}, [ narrow, settingsOpen, showNavigation ] );

	// Each opening starts fresh.
	useEffect( () => {
		if ( settings !== 'ai' && settings !== 'providers' ) setProviderIntent( connector );
		if ( ! settings ) {
			setHistory( { entries: [], index: -1 } );
			setQuery( '' );
			setHighlightedResult( undefined );
			setSearchAnnouncement( '' );
			setShowNavigation( false );
			setDiscardExit( null );
			setTarget( null );
			pendingExit.current = null;
		}
	}, [ settings, connector ] );

	// A link's setting leaves the URL once taken, so following it again reveals it again.
	useEffect( () => {
		if ( settingsFocus || linkedSection ) {
			setQuery( '' );
			setHighlightedResult( undefined );
			setSearchAnnouncement( '' );
			setShowNavigation( false );
			setTarget( focusId ? { id: focusId, focus: true } : null );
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
	}, [ settingsFocus, focusId, linkedSection, navigate ] );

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

	const confirmExit = ( exit: () => void ) => setDiscardExit( () => exit );

	const go = ( next: SettingsSectionId, onNavigate?: () => void ) => {
		const navigateToSection = () => {
			setShowNavigation( false );
			onNavigate?.();
			if ( next === section ) return;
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
		setTarget( null );
		if ( next !== section && skillDirty ) {
			confirmExit( navigateToSection );
		} else {
			navigateToSection();
		}
	};

	const traverse = ( step: -1 | 1 ) => {
		const index = history.index + step;
		const next = history.entries[ index ];
		if ( next ) {
			go( next, () => setHistory( { ...history, index } ) );
		}
	};

	const closeNow = useCallback( () => {
		void navigate( {
			to: '.',
			state: true,
			search: ( {
				settings: _section,
				settingsSite: _site,
				settingsFocus: _focus,
				settingsPortRecovery: _portRecovery,
				...rest
			}: Record< string, unknown > ) => rest,
			replace: true,
		} );
	}, [ navigate ] );

	useEffect( () => {
		if ( settings && settingsPortRecovery && ! sitePending && ! site ) {
			toast.error( __( 'This site is no longer available' ) );
			closeNow();
		}
	}, [ settings, settingsPortRecovery, sitePending, site, closeNow ] );

	// Keep the form mounted while confirming so cancellation preserves its draft.
	const close = () => {
		if ( siteDirty || skillDirty ) {
			confirmExit( closeNow );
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
		if ( ! settings || ! providerSection ) {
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
	}, [ content, providerSection, settings, connectionOpen ] );

	// Reveals the setting a link or search result points at.
	useEffect( () => {
		const root = content;
		if ( ! target || ! root || connectionOpen || ! panelVisible ) {
			return;
		}
		let row: HTMLElement | undefined;
		let frame = 0;
		const reveal = () => {
			row = findRow( root, target.id );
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
			if ( target.focus ) frame = requestAnimationFrame( () => row && focusControl( row ) );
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
	}, [ target, section, content, connectionOpen, panelVisible ] );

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

	const sectionCapabilities = {
		signedIn,
		hasAiProviderChoice: hasAiProviderChoice( aiSettings ),
		localMachine,
		loopbackSignIn,
		globalSkills,
		checkpoints,
		bots: localMachine && preferences?.multiplayer,
		chatArchivePreference: preferences?.confirmChatArchive !== undefined,
		followUpPreference: preferences?.followUpBehavior !== undefined,
		experimentalFeatures: preferences?.experimentalFeatures,
	};
	const results = searchSettings( query, scope, {
		...sectionCapabilities,
		hasSite: !! site,
	} );
	const searching = !! query.trim();
	const resultsLabel = __( 'Matching settings' );
	const resultItems = results.map( ( result ) => ( {
		result,
		value: `${ result.scope }:${ result.section.id }:${ encodeURIComponent(
			result.setting?.id ?? result.setting?.title ?? ''
		) }`,
		label: result.setting?.title ?? result.section.label,
		ariaDescription:
			result.scope === 'site' ? __( 'Site settings' ) : __( 'WordPress Studio settings' ),
		icon: result.section.icon,
		trailing: (
			<TabsScopeLabel>{ result.scope === 'site' ? __( 'Site' ) : __( 'App' ) }</TabsScopeLabel>
		),
	} ) );
	const resultGroups = [ { label: resultsLabel, items: resultItems } ];
	const activeResult = getActiveCommand( resultGroups, highlightedResult );
	const updateQuery = ( value: string ) => {
		setQuery( value );
		setHighlightedResult( undefined );
		setSearchAnnouncement( '' );
	};
	const openResult = ( value: string ) => {
		const item = resultItems.find( ( item ) => item.value === value );
		if ( ! item ) return;
		const { result } = item;
		go( result.section.id, () => {
			setHighlightedResult( value );
			if ( result.setting ) {
				setTarget( { id: result.setting.id ?? result.setting.title, focus: false } );
			}
			setSearchAnnouncement(
				result.setting
					? sprintf(
							/* translators: 1: setting name, 2: settings section. */
							__( 'Showing %1$s in %2$s.' ),
							result.setting.title,
							result.section.label
					  )
					: sprintf( __( 'Showing %s settings.' ), result.section.label )
			);
		} );
	};
	const sections = getSections( scope, sectionCapabilities );
	const listedSection = getListedSection( section, sectionCapabilities );
	const current = sections.find( ( entry ) => entry.id === listedSection ) ?? sections[ 0 ];

	const providerSignInDialog = providerSignInOpen && providerSignIn && (
		<ProviderSignIn { ...providerSignIn } onClose={ closeProviderSignIn } />
	);
	const settingsDialog = (
		<Dialog
			replaceable
			open={ !! settings && ! hideSettings }
			onOpenChange={ ( isOpen ) => ! isOpen && close() }
		>
			<DialogContent
				className={ discardExit ? styles.confirmingDiscard : undefined }
				layout="settings"
				finalFocus={ hideSettings ? false : undefined }
				motion={ hideSettings ? 'none' : 'default' }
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
					value={ searching ? null : listedSection }
					onValueChange={ ( next: SettingsSectionId ) => go( next ) }
				>
					<TabsSidebar
						className={ clsx(
							narrow && styles.narrowSidebar,
							! navigationVisible && styles.hidden
						) }
					>
						{ narrow && (
							<PanelHeader
								title={ __( 'Settings' ) }
								onClose={ close }
								closeLabel={ __( 'Close settings' ) }
							/>
						) }
						<div className={ styles.sidebarHeader }>
							<Tabs
								value={ scope }
								onValueChange={ ( next: SettingsScope ) =>
									go( next === 'site' ? siteSection : 'general' )
								}
							>
								<TabsList variant="scope" aria-label={ __( 'Settings scope' ) }>
									<TabsTrigger value="studio">{ __( 'App' ) }</TabsTrigger>
									<TabsTrigger value="site" disabled={ ! site }>
										{ __( 'Site' ) }
									</TabsTrigger>
									<TabsScopeIndicator />
								</TabsList>
							</Tabs>
						</div>
						<InputGroup className={ styles.search }>
							<InputGroupInput
								ref={ searchInput }
								role="combobox"
								aria-autocomplete="list"
								aria-expanded={ !! activeResult }
								aria-controls={ activeResult ? searchResultsId : undefined }
								aria-activedescendant={
									activeResult ? `${ searchResultsId }-${ activeResult.value }` : undefined
								}
								placeholder={ __( 'Search' ) }
								aria-label={ __( 'Search settings' ) }
								value={ query }
								onChange={ ( event ) => updateQuery( event.target.value ) }
								onKeyDown={ ( event ) => {
									const composing = isImeComposing( event );
									if ( event.key === 'Escape' && ( composing || query ) ) {
										event.stopPropagation();
										if ( ! composing ) updateQuery( '' );
									} else if (
										! composing &&
										( event.key === 'ArrowUp' ||
											event.key === 'ArrowDown' ||
											event.key === 'Enter' ) &&
										! event.metaKey &&
										! event.ctrlKey &&
										! event.altKey &&
										! event.shiftKey
									) {
										handleCommandKey(
											event,
											resultGroups,
											activeResult?.value,
											setHighlightedResult,
											openResult
										);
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
										onClick={ () => {
											updateQuery( '' );
											searchInput.current?.focus();
										} }
									/>
								</InputGroupAddon>
							) : null }
						</InputGroup>
						{ ! searching ? (
							<TabsList
								className={ styles.sectionList }
								variant="sidebar"
								aria-label={ __( 'Settings sections' ) }
							>
								{ sections
									.filter( ( { id } ) => getListedSection( id, sectionCapabilities ) === id )
									.map( ( entry ) => (
										<TabsTrigger
											key={ entry.id }
											value={ entry.id }
											aria-controls={ panelId }
											onClick={ () => {
												if ( narrow && entry.id === section ) setShowNavigation( false );
											} }
										>
											<entry.icon />
											<MarqueeLabel>{ entry.label }</MarqueeLabel>
										</TabsTrigger>
									) ) }
							</TabsList>
						) : activeResult ? (
							<CommandList
								className={ styles.searchResults }
								id={ searchResultsId }
								tabIndex={ -1 }
								label={ resultsLabel }
								layout="palette"
								wrapLabels
								groups={ resultGroups }
								highlighted={ activeResult.value }
								onHighlight={ setHighlightedResult }
								onSelect={ openResult }
							/>
						) : (
							<p role="status" className={ styles.empty }>
								{ __( 'No settings found.' ) }
							</p>
						) }
					</TabsSidebar>
					<VisuallyHidden role="status">{ searchAnnouncement }</VisuallyHidden>
					<DialogPanel
						className={ clsx( styles.content, ! panelVisible && styles.hidden ) }
						id={ panelId }
						role={ searching ? 'region' : 'tabpanel' }
						aria-label={ current.label }
						scrollRef={ setContent }
						header={
							<PanelHeader
								title={
									narrow ? (
										<span ref={ panelTitle } tabIndex={ -1 } className={ styles.focusTitle }>
											{ current.label }
										</span>
									) : (
										current.label
									)
								}
								titleAlign="center"
								leading={
									narrow ? (
										<DialogBackButton
											label={ __( 'Back to settings sections' ) }
											onClick={ () => setShowNavigation( true ) }
										/>
									) : (
										<DialogBackButton
											label={ __( 'Back in settings' ) }
											shortcut={ {
												displayShortcut: displayShortcut.primary( '[' ),
												ariaKeyShortcut: ariaKeyShortcut.primary( '[' ),
											} }
											disabled={ history.index < 1 }
											onClick={ () => traverse( -1 ) }
										/>
									)
								}
								onClose={ close }
								closeLabel={ __( 'Close settings' ) }
								actionsPlacement={ narrow ? 'below' : 'inline' }
								actions={ <div ref={ setActions } className={ styles.actions } /> }
							/>
						}
					>
						<SettingsDialogContext.Provider
							value={ { actions, setSiteDirty, setSkillDirty, settle } }
						>
							{ scope === 'studio' ? (
								<SettingsLinkContext.Provider value>
									<ProviderSignInContext.Provider
										value={ ( provider, method, onConnected ) => {
											restoreProviderFocus.current =
												method === 'grok' || method === 'chatgpt' ? method : provider;
											setProviderSignIn( { provider, method, onConnected } );
										} }
									>
										<StudioSection
											id={ section }
											onClose={ close }
											onNavigate={ go }
											hasSite={ !! site }
											bots={ !! sectionCapabilities.bots }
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
									{ scope === 'site' && section === 'site-connections' ? (
										<SiteConnections
											key={ site.id }
											site={ site }
											onManageProviders={ () => go( 'hosting' ) }
										/>
									) : null }
									{ scope === 'site' && section === 'site-checkpoints' ? (
										<SiteCheckpoints key={ site.id } site={ site } />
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
											portRecovery={ localMachine ? settingsPortRecovery : undefined }
											onFinishPortRecovery={ closeNow }
										/>
									</div>
								</>
							) : null }
						</SettingsDialogContext.Provider>
					</DialogPanel>
				</Tabs>
				{ nestedProviderSignIn && providerSignInDialog }
				<SpacefastConnectDialog
					open={ spacefastOpen }
					pending={ spacefast.pending }
					isPending={ spacefast.isPending }
					error={ spacefast.error?.message }
					onRetry={ spacefast.start }
					onClose={ () => setShowingSpacefast( false ) }
				/>
			</DialogContent>

			<DiscardChangesDialog
				open={ !! discardExit }
				onOpenChange={ ( isOpen ) => {
					if ( ! isOpen ) setDiscardExit( null );
				} }
				onDiscard={ () => {
					setDiscardExit( null );
					discardExit?.();
				} }
			/>
		</Dialog>
	);

	return (
		<>
			{ settingsDialog }
			{ ! nestedProviderSignIn && providerSignInDialog }
		</>
	);
}
