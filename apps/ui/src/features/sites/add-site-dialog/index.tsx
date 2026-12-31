import { pendingTourGallery, Tour } from '@/features/tour';
import { useTourProgress } from '@/data/queries/use-tour-progress';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { inspectBlueprint } from '@studio/blueprints';
import { ACCEPTED_ADD_SITE_FILE_TYPES } from '@studio/common/constants';
import { isSupportedBackupFilename } from '@studio/common/lib/backup-files';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { validateSelectedSitePath } from '@studio/common/lib/site-path-validation';
import {
	DropOverlay,
	Button,
	Dialog,
	DialogBackButton,
	DialogContent,
	DialogFooter,
	DialogPanel,
	DialogTitle,
	PanelHeader,
	Spinner,
	SidebarGroupHeader,
	SidebarGroupLabel,
	Tabs,
	TabsList,
	TabsSidebar,
	TabsTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { CloudIcon, DownloadIcon, PlusIcon } from '@studio/ds/icons';
import { useRouter, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useId,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useBlueprints } from '@/data/queries/use-blueprints';
import { usePathValidator } from '@/data/queries/use-create-site-helpers';
import { useSitesProviders } from '@/data/queries/use-remote-sites';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { notifySiteCreated, useCreateSite, useSites } from '@/data/queries/use-sites';
import { useSiteSyncActivity } from '@/data/sync-activity';
import { useFileDrop } from '@/data/use-composer-attachments';
import { useOpenSiteChat } from '@/data/use-open-site';
import { saveComposerDraft } from '@/features/composer';
import { createSelectedBlueprint } from '@/features/sites/blueprint-selection';
import { SiteFileUpload } from '@/features/sites/blueprint-upload';
import { isBlueprintFile } from '@/features/sites/blueprint-upload/load-blueprint-file';
import { useBlueprintUpload } from '@/features/sites/blueprint-upload/use-blueprint-upload';
import { pendingBackupSlot } from '@/features/sites/pending-backup';
import { pendingBlueprintSlot } from '@/features/sites/pending-blueprint';
import { pendingSiteFolderSlot } from '@/features/sites/pending-site-folder';
import { pendingSshSiteSlot } from '@/features/sites/pending-ssh-site';
import {
	getAddSiteFlowType,
	getAddSitePathView,
	trackAddSiteEvent,
	useAddSitePathViewed,
	useTrackWhenVisible,
} from './add-site-tracks';
import { getUseCases } from './blueprint-catalog';
import { BlueprintDetails } from './blueprint-details';
import { BlueprintGallery } from './blueprint-gallery';
import { ConnectPanel } from './connect-panel';
import {
	AddSiteContext,
	type AddSiteContextValue,
	type CreatedSetupSite,
	type SetupSource,
} from './context';
import { CreatePanel, mapBlueprintToFormValues } from './create-panel';
import { ImportPanel } from './import-panel';
import { NewLiveSitePanel } from './new-live-site-panel';
import { StaticImportPanel } from './static-import-panel';
import { getStaticSiteName } from './static-site-source';
import { StaticSiteUrlForm } from './static-site-url-form';
import styles from './style.module.css';
import { useSetupSource } from './use-setup-source';
import type { SelectedBlueprint } from '@/features/sites/blueprint-selection';
import type { CreateSiteFormDraft } from '@/features/sites/create-site-form';
import type { AddSiteSection } from '@/features/sites/use-open-add-site';
import type { ProviderSites, SitesProviderId } from '@studio/providers';
import type { LibraryBlueprint } from '@studio/blueprints';

type View =
	| { name: 'gallery'; useCase?: string }
	| { name: 'details'; blueprint: LibraryBlueprint; useCase?: string }
	| { name: 'setup'; from?: View }
	| { name: 'connect'; ssh?: true; resolved?: ProviderSites[ SitesProviderId ] }
	| { name: 'import' };

function getInitialView( section: AddSiteSection, local: boolean ): View {
	if ( section === 'blank' ) return { name: 'setup' };
	if ( local && ( section === 'upload' || section === 'import' ) ) return { name: 'import' };
	return { name: section === 'connect' ? 'connect' : 'gallery' };
}

function isImageFile( file: { type: string } ) {
	return file.type.startsWith( 'image/' );
}

function canDropSiteFiles( transfer: DataTransfer ) {
	const files = Array.from( transfer.items ?? [] ).filter( ( item ) => item.kind === 'file' );
	const draggedFiles = files.length > 0 ? files : Array.from( transfer.files ?? [] );
	return draggedFiles.length === 0 || draggedFiles.some( ( file ) => ! isImageFile( file ) );
}

/**
 * Creates, connects or imports a site over the current screen, opened by the
 * `addSite` search param (`?addSite=connect`). `pin` pins the new site. It waits
 * for Settings to close when both are asked for. A host without a local machine makes the new site
 * on the user's account.
 */
export function AddSiteDialog() {
	const connector = useConnector();
	const local = connector.capabilities.localMachine;
	const canUseSsh = useSitesProviders( 'pull' ).includes( 'ssh' );
	const { data: sites } = useSites();
	const { generateProposedPath } = usePathValidator( sites, true );
	const createSite = useCreateSite();
	const addingBlueprint = useRef< symbol | null >( null );
	const router = useRouter();
	const openSiteChat = useOpenSiteChat();
	const { addSite, pin, sidebarSection, settings } = useSearch( { strict: false } ) as {
		addSite?: AddSiteSection;
		pin?: true;
		sidebarSection?: string;
		settings?: string;
	};
	const { data: tourProgress } = useTourProgress();
	const [ openedWith, setOpenedWith ] = useState( addSite );
	const [ chosenView, replaceView ] = useState< View | null >( null );
	const initialView = useMemo(
		() => getInitialView( addSite ?? 'create', local ),
		[ addSite, local ]
	);
	const view = chosenView ?? initialView;
	const hasSidebar = view.name === 'gallery' || view.name === 'connect' || view.name === 'import';
	const tourGallery = useSyncExternalStore(
		pendingTourGallery.subscribe,
		pendingTourGallery.getSnapshot
	);
	const { data: blueprints, isError: libraryFailed } = useBlueprints(
		!! addSite && ! settings && ( hasSidebar || !! tourGallery?.blueprint )
	);
	const useCases = getUseCases( blueprints ?? [] );
	const scrollArea = useRef< HTMLDivElement >( null );
	const scrollPositions = useRef( new Map< View, number >() );

	const [ viewHistory, setViewHistory ] = useState< View[] >( [] );
	const setView = useCallback(
		( next: View ) => {
			scrollPositions.current.set( view, scrollArea.current?.scrollTop ?? 0 );
			setViewHistory( ( history ) => [ ...history, view ] );
			replaceView( next );
		},
		[ view ]
	);
	useEffect( () => {
		const frame = requestAnimationFrame( () => {
			if ( scrollArea.current )
				scrollArea.current.scrollTop = scrollPositions.current.get( view ) ?? 0;
		} );
		return () => cancelAnimationFrame( frame );
	}, [ view ] );
	const visit = useMemo( () => Symbol( addSite ), [ addSite ] );
	const activeVisit = useRef< symbol | null >( null );
	const opener = useRef< HTMLElement | null >( null );
	const getFinalFocus = () =>
		opener.current?.isConnected
			? opener.current
			: document.querySelector< HTMLElement >( '[data-add-first-site]' ) ?? true;
	useLayoutEffect( () => {
		activeVisit.current = visit;
		if ( addSite ) {
			const active = document.activeElement;
			opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
		}
		return () => {
			activeVisit.current = null;
		};
	}, [ visit, addSite ] );
	const isDialogOpen = useCallback( () => activeVisit.current === visit, [ visit ] );
	const [ progress, setVisitProgress ] = useState< string | null >( null );
	const setProgress = useCallback(
		( message: string | null ) => {
			if ( isDialogOpen() ) setVisitProgress( message );
		},
		[ isDialogOpen ]
	);
	const [ createdSite, setCreatedSite ] = useState< CreatedSetupSite >();
	const [ followedSite, setFollowedSite ] = useState< string >();
	const [ actions, setActions ] = useState< HTMLElement | null >( null );
	const [ formActions, setFormActions ] = useState< HTMLElement | null >( null );
	const [ isBlueprintValid, setIsBlueprintValid ] = useState( true );
	const [ lastViewed, setLastViewed ] = useState< string >();
	const [ setupDraft, setSetupDraft ] = useState< CreateSiteFormDraft >();
	const [ connectQuery, setConnectQuery ] = useState( '' );
	const [ sshDraft, setSshDraft ] = useState< Record< string, string > >();
	const [ sshFromLink, setSshFromLink ] = useState( false );
	const { source, setSource, adoptFolder, folderResetKey, removeFolder } = useSetupSource();
	const briefDraftKey = useId();
	const createdSiteRef = useRef( false );
	const closedTrackedRef = useRef( false );
	const dialogVisible = !! addSite && ! settings;
	useTrackWhenVisible( dialogVisible, addSite ?? '', () => {
		createdSiteRef.current = false;
		closedTrackedRef.current = false;
		trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED );
	} );
	useAddSitePathViewed( dialogVisible, getAddSitePathView( view, source ) );
	useEffect( () => {
		if ( addSite ) return;
		scrollPositions.current.clear();
		setSource( { type: 'blank' } );
		saveComposerDraft( briefDraftKey, { text: '', attachments: [] } );
	}, [ addSite, briefDraftKey, setSource ] );
	const popup = useRef< HTMLDivElement >( null );
	const createTab = useRef< HTMLButtonElement >( null );
	const getInitialFocus = useCallback(
		() =>
			popup.current?.querySelector< HTMLElement >(
				'input:not([type="file"]), [data-start-blank], [data-site-file-upload]'
			) ??
			popup.current ??
			true,
		[]
	);
	if ( addSite !== openedWith ) {
		setOpenedWith( addSite );
		if ( addSite ) {
			replaceView( null );
			setViewHistory( [] );
			setVisitProgress( null );
			setCreatedSite( undefined );
			setFollowedSite( undefined );
			setLastViewed( undefined );
			setSetupDraft( undefined );
			setConnectQuery( '' );
			setSshDraft( undefined );
			setSshFromLink( false );
			setIsBlueprintValid( true );
		}
	}
	useEffect( () => {
		if ( ! addSite || ! tourGallery || progress ) return;
		if ( tourGallery.blueprint && ! blueprints && ! libraryFailed ) return;
		pendingTourGallery.clear( tourGallery );
		const blueprint = blueprints?.find( ( item ) => item.slug === tourGallery.blueprint );
		if ( blueprint && ( view.name !== 'details' || view.blueprint.slug !== blueprint.slug ) ) {
			setView( { name: 'details', blueprint } );
		} else if ( ! blueprint && ( view.name !== 'gallery' || view.useCase ) ) {
			setView( { name: 'gallery' } );
		}
	}, [ addSite, tourGallery, blueprints, libraryFailed, progress, setView, view ] );

	const pendingBlueprint = useSyncExternalStore(
		pendingBlueprintSlot.subscribe,
		pendingBlueprintSlot.getSnapshot
	);
	const pendingFolder = useSyncExternalStore(
		pendingSiteFolderSlot.subscribe,
		pendingSiteFolderSlot.getSnapshot
	);
	const showSetup = useCallback( () => {
		if ( view.name === 'setup' ) return;
		const reversedIndex = [ ...viewHistory ]
			.reverse()
			.findIndex( ( item ) => item.name === 'setup' );
		const previousSetup = reversedIndex < 0 ? -1 : viewHistory.length - 1 - reversedIndex;
		if ( previousSetup >= 0 ) {
			replaceView( viewHistory[ previousSetup ] );
			setViewHistory( viewHistory.slice( 0, previousSetup ) );
		} else {
			setView( { name: 'setup', from: view } );
		}
	}, [ view, viewHistory, setView ] );
	const selectSetupSource = useCallback(
		( next: Exclude< SetupSource, { type: 'folder' } > ) => {
			if ( view.name !== 'setup' && source.type === 'folder' ) {
				setSetupDraft( ( current ) => {
					if ( ! current?.isWordPress ) return current;
					const {
						path: _path,
						isWordPress: _isWordPress,
						matchSiteName: _matchSiteName,
						...draft
					} = current;
					return draft;
				} );
			}
			setSource( next );
			showSetup();
		},
		[ setSource, showSetup, source.type, view.name ]
	);
	useEffect( () => {
		if ( ! addSite || ! pendingBlueprint ) return;
		pendingBlueprintSlot.clear( pendingBlueprint );
		setIsBlueprintValid( true );
		selectSetupSource( { type: 'blueprint', blueprint: pendingBlueprint } );
	}, [ addSite, pendingBlueprint, selectSetupSource ] );
	useEffect( () => {
		if ( ! addSite || ! pendingFolder ) return;
		if ( view.name !== 'setup' || source.type === 'connect' ) {
			setSource( { type: 'blank' } );
			setView( { name: 'setup', from: view } );
		}
	}, [ addSite, pendingFolder, setSource, setView, source.type, view ] );
	const selectBlueprint = useCallback(
		( blueprint: SelectedBlueprint ) => {
			// For a Blueprint that didn't come through its details: an upload, or a link.
			connector.prefetchBlueprintPackages?.( blueprint.blueprint );
			setIsBlueprintValid( true );
			selectSetupSource( { type: 'blueprint', blueprint } );
		},
		[ connector, selectSetupSource ]
	);
	const selectBackup = useCallback(
		( backup: File | { name: string; path: string } ) => {
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'import' } );
			selectSetupSource( { type: 'import', backup } );
		},
		[ connector, selectSetupSource ]
	);
	const canImportStaticSites = connector.capabilities.staticSiteImport === true;
	const selectStaticSite = useCallback(
		( staticSource: string, name = getStaticSiteName( staticSource ) ) => {
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, {
				flow_type: 'static_site_import',
			} );
			selectSetupSource( { type: 'static', source: staticSource, name } );
		},
		[ connector, selectSetupSource ]
	);
	const pendingBackup = useSyncExternalStore(
		pendingBackupSlot.subscribe,
		pendingBackupSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! addSite || ! pendingBackup || progress ) return;
		selectBackup( pendingBackup );
		pendingBackupSlot.clear( pendingBackup );
	}, [ addSite, pendingBackup, progress, selectBackup ] );
	const pendingSshSite = useSyncExternalStore(
		pendingSshSiteSlot.subscribe,
		pendingSshSiteSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! addSite || ! pendingSshSite || progress ) return;
		pendingSshSiteSlot.clear( pendingSshSite );
		if ( ! canUseSsh ) return;
		setSshDraft( pendingSshSite );
		setSshFromLink( true );
		setView( { name: 'connect', ssh: true } );
	}, [ addSite, pendingSshSite, progress, canUseSsh, setView ] );
	const upload = useBlueprintUpload( {
		enabled: local && !! addSite && ! settings && ! progress,
		onSelect: selectBlueprint,
		onValidityChange: setIsBlueprintValid,
		onBackup: selectBackup,
	} );
	const [ dropTarget, setDropTarget ] = useState< HTMLDivElement | null >( null );
	const setPopup = useCallback( ( element: HTMLDivElement | null ) => {
		popup.current = element;
		setDropTarget( element );
	}, [] );
	const { handleFile, cancel: cancelUpload } = upload;
	const handleSiteFile = useCallback(
		( file: File ) => {
			if ( progress ) return;
			if (
				! isBlueprintFile( file ) &&
				isSupportedBackupFilename( file.name, ACCEPTED_ADD_SITE_FILE_TYPES )
			) {
				cancelUpload();
				selectBackup( file );
				return;
			}
			void handleFile( file, true );
		},
		[ progress, handleFile, cancelUpload, selectBackup ]
	);
	const folderRequest = useRef( 0 );
	useEffect( () => {
		folderRequest.current += 1;
	}, [ addSite, settings, view, progress, source ] );
	const handleFolder = useCallback(
		async ( path = '', usePath = false ) => {
			if ( progress || ! addSite || settings ) return;
			const request = ++folderRequest.current;
			const folder = await connector.selectSiteFolder( path, { allowSiteFiles: true, usePath } );
			if ( ! folder ) return;
			if ( request !== folderRequest.current ) return;
			if ( folder.file ) {
				selectBackup( folder.file );
				return;
			}
			if ( folder.blueprint ) {
				selectBlueprint(
					createSelectedBlueprint( folder.blueprint, { name: folder.name, size: 0 }, folder.path )
				);
				return;
			}
			if ( ! folder.isWordPress && folder.isStaticSite && canImportStaticSites ) {
				selectStaticSite( folder.path, folder.name );
				return;
			}
			if ( ! folder.isWordPress ) {
				throw new Error(
					canImportStaticSites
						? __( 'Choose a folder containing an existing WordPress site or a static HTML site.' )
						: __( 'Choose a folder containing an existing WordPress site.' )
				);
			}
			const match = await connector.findSamePath(
				( sites ?? [] ).map( ( site ) => site.path ),
				folder.path
			);
			if ( request !== folderRequest.current ) return;
			const validated = validateSelectedSitePath( folder, match !== -1, false );
			if ( validated.error ) throw new Error( validated.error );
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'import' } );
			setSource( { type: 'folder', folder } );
			pendingSiteFolderSlot.set( folder );
			showSetup();
		},
		[
			progress,
			addSite,
			settings,
			connector,
			sites,
			showSetup,
			selectBlueprint,
			selectBackup,
			selectStaticSite,
			canImportStaticSites,
			setSource,
		]
	);
	const onFiles = useCallback(
		( files: FileList, transfer: DataTransfer ) => {
			if ( progress ) return;
			const file = Array.from( files ).find( ( candidate ) => ! isImageFile( candidate ) );
			if ( ! file ) return;
			const directory = Array.from( transfer.items ?? [] ).some(
				( item ) => item.webkitGetAsEntry?.()?.isDirectory
			);
			if ( ! directory ) {
				handleSiteFile( file );
				return;
			}
			if ( ! connector.capabilities.nativeFolderPicker ) {
				toast.error( __( 'Open the WordPress Studio app to add an existing WordPress folder.' ) );
				return;
			}
			void ( async () => {
				const path = await connector.getFilePath( file );
				await handleFolder( path, true );
			} )().catch( ( error ) =>
				toast.error( __( 'Couldn’t open the folder' ), { description: getErrorMessage( error ) } )
			);
		},
		[ connector, handleFolder, handleSiteFile, progress ]
	);
	const isDragging = useFileDrop(
		local && addSite && ! settings ? dropTarget : null,
		onFiles,
		canDropSiteFiles
	);

	const { customSections, pinSite, saveAsync } = useSidebarPreferences();
	const placeNewSite = ( siteId: string ) => {
		if ( pin ) {
			pinSite( siteId );
		} else if ( sidebarSection && customSections ) {
			return saveAsync( {
				sidebarSectionChange: { type: 'moveSites', siteIds: [ siteId ], sectionId: sidebarSection },
			} );
		}
	};
	const close = () => {
		if ( ! createdSiteRef.current && ! closedTrackedRef.current ) {
			closedTrackedRef.current = true;
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED, {
				flow_type: getAddSiteFlowType( { view, source, briefDraftKey } ),
			} );
		}
		activeVisit.current = null;
		void router.navigate( {
			to: '.',
			state: true,
			search: ( {
				addSite: _section,
				pin: _pin,
				sidebarSection: _sidebarSection,
				...rest
			}: Record< string, unknown > ) => rest,
			replace: true,
		} );
	};

	const finishCreation: AddSiteContextValue[ 'finishCreation' ] = async (
		site,
		{ sessionId, openSite } = {}
	) => {
		createdSiteRef.current = true;
		const open = sessionId
			? () => openSiteChat( site.id, sessionId )
			: openSite ??
			  ( () => router.navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } ) );
		// Only the empty workspace needs a destination. A chat or site under the dialog stays put.
		if ( isDialogOpen() ) {
			const { pathname } = router.history.location;
			if ( pathname === '/' || pathname === '/sites' ) {
				if ( local ) notifySiteCreated( site );
				return open();
			}
			close();
		}
		notifySiteCreated( site, {
			label: sessionId ? __( 'Open chat' ) : __( 'Open site' ),
			onClick: open,
		} );
	};
	const choosingBlueprint =
		setupDraft !== undefined || viewHistory.some( ( entry ) => entry.name === 'setup' );
	const addBlueprint = async ( blueprint: SelectedBlueprint ) => {
		if ( addingBlueprint.current === visit ) return;
		const { name: baseName, ...defaults } = mapBlueprintToFormValues( blueprint );
		if ( ! sites || inspectBlueprint( blueprint.blueprint ).multisite || defaults.customDomain ) {
			selectBlueprint( blueprint );
			return;
		}
		addingBlueprint.current = visit;
		setProgress( __( 'Creating site…' ) );
		let creating = false;
		try {
			const name = await connector.generateNumberedSiteName(
				baseName?.trim() || blueprint.title,
				sites
			);
			const { path, error } = await generateProposedPath( name );
			if ( error ) {
				if ( isDialogOpen() ) selectBlueprint( blueprint );
				else toast.error( __( 'Couldn’t add the Blueprint' ), { description: error } );
				return;
			}
			creating = true;
			const site = await createSite.mutateAsync( {
				...defaults,
				name,
				path,
				blueprint: blueprint.source,
			} );
			void placeNewSite( site.id );
			await finishCreation( site );
		} catch ( error ) {
			if ( isDialogOpen() ) selectBlueprint( blueprint );
			else if ( ! creating )
				toast.error( __( 'Couldn’t add the Blueprint' ), {
					description: getErrorMessage( error ),
				} );
		} finally {
			if ( addingBlueprint.current === visit ) addingBlueprint.current = null;
			setProgress( null );
		}
	};
	const context = {
		isDialogOpen,
		finishCreation,
		setProgress,
		followSite: ( siteId: string | undefined ) => {
			if ( isDialogOpen() ) setFollowedSite( siteId );
		},
		actions,
		formActions,
		isBlueprintValid,
		placeNewSite,
		setupDraft,
		setSetupDraft,
		source,
		adoptFolder,
		folderResetKey,
		clearSetupSource: () => {
			cancelUpload();
			if ( source.type === 'folder' ) removeFolder();
			else setSource( { type: 'blank' } );
		},
		browseBlueprints: () => {
			cancelUpload();
			setView( { name: 'gallery' } );
		},
		onFile: handleSiteFile,
		onFolder: handleFolder,
		createdSite,
		setCreatedSite,
		briefDraftKey,
	};

	const parentView: View | undefined = view.name === 'setup' ? view.from : undefined;
	const previousView = viewHistory[ viewHistory.length - 1 ] ?? parentView;
	const back = previousView
		? () => {
				scrollPositions.current.set( view, scrollArea.current?.scrollTop ?? 0 );
				setViewHistory( ( history ) => history.slice( 0, -1 ) );
				replaceView( previousView );
		  }
		: undefined;
	const goBack = () => {
		if ( progress ) return;
		upload.cancel();
		if ( createdSite || ( ! back && view.name === 'gallery' && ! view.useCase ) ) {
			close();
			return;
		}
		if ( ! back ) {
			scrollPositions.current.set( view, scrollArea.current?.scrollTop ?? 0 );
			replaceView( { name: 'gallery' } );
			return;
		}
		back?.();
		if ( view.name === 'gallery' && previousView?.name === 'gallery' ) {
			createTab.current?.focus();
		}
	};

	const dialogTitle = __( 'Add a WordPress' );
	const isSsh = view.name === 'connect' && view.ssh && canUseSsh;
	const title =
		view.name === 'details'
			? view.blueprint.title
			: view.name === 'setup'
			? source.type === 'connect'
				? __( 'Set up local site' )
				: __( 'Set up your WordPress' )
			: view.name === 'connect'
			? view.resolved
				? 'multisite' in view.resolved && view.resolved.multisite
					? __( 'WordPress multisite' )
					: __( 'Where do you want to work?' )
				: isSsh
				? __( 'Find a site via SSH' )
				: __( 'Existing site' )
			: view.name === 'import'
			? canImportStaticSites
				? __( 'Import a blueprint, backup, or static site' )
				: __( 'Import a blueprint or backup' )
			: view.useCase
			? useCases.find( ( category ) => category.slug === view.useCase )?.name ?? view.useCase
			: __( 'Create a new WordPress' );

	const navValue =
		view.name === 'gallery'
			? view.useCase
				? `category:${ view.useCase }`
				: 'create'
			: view.name;
	const navItems = [
		{ value: 'create', label: __( 'New' ), icon: <PlusIcon /> },
		{ value: 'connect', label: __( 'Existing site' ), icon: <CloudIcon /> },
		...( local ? [ { value: 'import', label: __( 'Import' ), icon: <DownloadIcon /> } ] : [] ),
	];

	const selectSection = ( value: string ) => {
		if ( progress ) return;
		const useCase = value.startsWith( 'category:' ) ? value.slice( 'category:'.length ) : undefined;
		if (
			value !== navValue &&
			( useCase || ( value === 'create' && view.name === 'gallery' && view.useCase ) )
		) {
			void connector
				.trackEvent( TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, {
					use_case: useCase ?? 'all',
				} )
				.catch( () => undefined );
		}
		upload.cancel();
		setIsBlueprintValid( true );
		setView(
			value === 'connect' || value === 'import'
				? { name: value }
				: {
						name: 'gallery',
						useCase,
				  }
		);
	};

	const hasBreadcrumb = view.name === 'details';
	const panel = (
		<DialogPanel
			scrollRef={ scrollArea }
			footer={
				view.name === 'setup' ? (
					<DialogFooter ref={ setFormActions } className={ styles.setupFooter } />
				) : undefined
			}
			header={
				<PanelHeader
					titleAlign={ hasBreadcrumb ? 'start' : 'center' }
					leading={
						<div className={ styles.leading }>
							<DialogBackButton
								label={
									previousView?.name === 'gallery' &&
									( view.name === 'details' || view.name === 'gallery' )
										? __( 'Back to Blueprints' )
										: __( 'Back' )
								}
								disabled={ !! progress }
								onClick={ goBack }
							/>
							{ hasBreadcrumb ? (
								<>
									<Button
										variant="inline-text"
										size="inline"
										disabled={ !! progress }
										onClick={ back }
									>
										{ __( 'Blueprints' ) }
									</Button>
									<span aria-hidden="true" className={ styles.crumbSeparator }>
										/
									</span>
								</>
							) : null }
						</div>
					}
					title={
						<span
							className={ view.name === 'connect' ? styles.connectTitle : styles.title }
							title={ title }
						>
							{ title }
						</span>
					}
					actions={
						view.name === 'details' ? (
							<div ref={ setActions } className={ styles.actions } />
						) : progress && followedSite ? (
							<Progress siteId={ followedSite } />
						) : null
					}
					onClose={ close }
					closeLabel={ __( 'Close Add a WordPress' ) }
				/>
			}
		>
			<div className={ styles.content } inert={ progress ? true : undefined }>
				<AddSiteContext.Provider value={ context }>
					{ view.name === 'gallery' ? (
						<BlueprintGallery
							useCase={ view.useCase }
							focusSlug={ lastViewed }
							onClearFilters={ () => {
								void connector
									.trackEvent( TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, {
										use_case: 'all',
									} )
									.catch( () => undefined );
								setView( { name: 'gallery' } );
							} }
							onBlank={ () => {
								setIsBlueprintValid( true );
								selectSetupSource( { type: 'blank' } );
							} }
							onView={ ( blueprint ) => {
								setLastViewed( blueprint.slug );
								setView( { name: 'details', blueprint, useCase: view.useCase } );
							} }
						/>
					) : null }
					{ view.name === 'details' ? (
						<BlueprintDetails
							blueprint={ view.blueprint }
							useCase={ view.useCase }
							choosingBlueprint={ choosingBlueprint || ! local }
							busy={ !! progress }
							onSelect={ choosingBlueprint || ! local ? selectBlueprint : addBlueprint }
						/>
					) : null }
					{ view.name === 'setup' ? (
						! local ? (
							<NewLiveSitePanel />
						) : source.type === 'import' && source.backup ? (
							<ImportPanel backup={ source.backup } />
						) : source.type === 'static' ? (
							<StaticImportPanel source={ source.source } name={ source.name } />
						) : (
							<CreatePanel />
						)
					) : null }
					{ view.name === 'connect' ? (
						<ConnectPanel
							ssh={ isSsh }
							resolved={ view.resolved }
							sshDraft={ sshDraft }
							sshFromLink={ sshFromLink }
							onResolved={ ( resolved, input ) => {
								setSshDraft( input );
								setView( { name: 'connect', ssh: true, resolved } );
							} }
							onUseSsh={ canUseSsh ? () => setView( { name: 'connect', ssh: true } ) : undefined }
							placeNewSite={ placeNewSite }
							isDialogOpen={ isDialogOpen }
							query={ connectQuery }
							onQueryChange={ setConnectQuery }
							onConnect={ ( provider, remote ) => {
								trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, {
									flow_type: 'sync',
								} );
								selectSetupSource( { type: 'connect', provider, remote } );
							} }
						/>
					) : null }
					{ view.name === 'import' ? (
						<>
							<SiteFileUpload
								onFile={ handleSiteFile }
								onChooseSource={
									connector.capabilities.nativeFolderPicker ? () => handleFolder() : undefined
								}
								staticSites={ canImportStaticSites }
								disabled={ !! progress }
							/>
							{ canImportStaticSites ? (
								<StaticSiteUrlForm
									disabled={ !! progress }
									onSubmit={ ( url ) => selectStaticSite( url ) }
								/>
							) : null }
						</>
					) : null }
				</AddSiteContext.Provider>
			</div>
		</DialogPanel>
	);

	return (
		<Dialog
			replaceable
			open={ !! addSite && ! settings }
			disablePointerDismissal={ tourProgress?.step === 'create' && ! tourProgress.pause }
			onOpenChange={ ( open ) => ! open && close() }
		>
			<DialogContent
				ref={ setPopup }
				data-dragging={ ( isDragging && ! progress ) || undefined }
				layout="creation"
				className={ view.name === 'setup' ? styles.setupDialog : undefined }
				initialFocus={ getInitialFocus }
				finalFocus={ getFinalFocus }
			>
				<DialogTitle render={ <VisuallyHidden /> }>{ dialogTitle }</DialogTitle>
				{ ( isDragging || upload.isLoading ) && ! progress ? (
					<DropOverlay>
						{ upload.isLoading ? <Spinner aria-hidden="true" /> : null }
						{ upload.isLoading ? __( 'Loading file…' ) : __( 'Drop to add site' ) }
					</DropOverlay>
				) : null }
				{ upload.isLoading ? (
					<VisuallyHidden role="status">{ __( 'Loading file…' ) }</VisuallyHidden>
				) : null }
				<Tour
					inSiteDialog
					blueprint={ view.name === 'details' ? view.blueprint.slug : undefined }
					onContinue={ sites?.length ? close : undefined }
					createStage={
						view.name === 'details' ? 'details' : view.name === 'setup' ? 'setup' : 'gallery'
					}
				/>
				{ hasSidebar ? (
					<Tabs layout="sidebar" value={ navValue } onValueChange={ selectSection }>
						<TabsSidebar
							className={ view.name === 'connect' ? styles.connectSidebar : undefined }
							inert={ progress ? true : undefined }
						>
							<TabsList variant="sidebar" aria-label={ __( 'Ways to add a site' ) }>
								{ navItems.map( ( item ) => (
									<TabsTrigger
										key={ item.value }
										ref={ item.value === 'create' ? createTab : undefined }
										value={ item.value }
									>
										{ item.icon }
										{ item.label }
									</TabsTrigger>
								) ) }
								<SidebarGroupHeader
									className={ styles.useCaseHeader }
									role="heading"
									aria-level={ 2 }
								>
									<SidebarGroupLabel>{ __( 'Blueprints' ) }</SidebarGroupLabel>
								</SidebarGroupHeader>
								{ useCases.map( ( { slug, name } ) => (
									<TabsTrigger key={ slug } value={ `category:${ slug }` }>
										{ name }
									</TabsTrigger>
								) ) }
							</TabsList>
						</TabsSidebar>
						{ panel }
					</Tabs>
				) : (
					panel
				) }
			</DialogContent>
		</Dialog>
	);
}

// The site's published progress re-renders only this line, not the panels.
function Progress( { siteId }: { siteId: string } ) {
	const activity = useSiteSyncActivity( siteId );
	const message = activity?.kind === 'pending' ? activity.message : undefined;
	if ( ! message ) return null;
	return (
		<p className={ styles.progress } role="status" aria-live="polite">
			<Spinner aria-hidden="true" />
			{ message }
		</p>
	);
}
