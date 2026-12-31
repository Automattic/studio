import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { validateSelectedSitePath } from '@studio/common/lib/site-path-validation';
import { replaceOpenDialogs } from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useEffect, useRef } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { usePublishPreviewSite } from '@/data/queries/use-preview-site';
import { isSiteIncomplete, SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { usePullSite } from '@/data/queries/use-sync-site';
import { resolveSettingsLink } from '@/data/settings-sections';
import { getSnapshotHostname } from '@/data/snapshot-url';
import { requestHeaderPanel } from '@/data/use-open-header-panel';
import { KEYBOARD_SETTINGS_SHORTCUT_KEY, useOpenSettings } from '@/data/use-open-settings';
import { useOpenSite, useRevealSiteChat } from '@/data/use-open-site';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import {
	useOpenAddSite,
	createSelectedBlueprint,
	pendingBlueprintSlot,
	pendingBackupSlot,
	pendingRemoteSiteSlot,
	pendingSiteFolderSlot,
	pendingSshSiteSlot,
} from '@/features/sites';
import { isShortcut } from '@/lib/keyboard';

export function useAppMenuNavigation() {
	const connector = useConnector();
	const openSettings = useOpenSettings();
	const openAddSite = useOpenAddSite();
	const openSite = useOpenSite();
	const { mutate: startSite } = useStartSiteWithChat();
	const queryClient = useQueryClient();
	const { mutate: pullSite } = usePullSite();
	const { mutate: publishPreview } = usePublishPreviewSite();

	const pickingFolder = useRef( false );
	const navigate = useNavigate();
	const revealSiteChat = useRevealSiteChat();
	useEffect(
		() =>
			connector.onOpenSiteConversation?.( ( params ) => {
				revealSiteChat( params.siteId );
				void navigate( { to: '/sites/$siteId/conversations/$conversationId', params } );
			} ),
		[ connector, navigate, revealSiteChat ]
	);

	useEffect( () => {
		const onKeyDown = ( event: KeyboardEvent ) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				! isShortcut( event, KEYBOARD_SETTINGS_SHORTCUT_KEY )
			) {
				return;
			}
			event.preventDefault();
			openSettings( 'keyboard' );
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ openSettings ] );

	useEffect(
		() =>
			connector.onOpenFolder( () => {
				if ( pickingFolder.current ) return;
				replaceOpenDialogs( () => {
					pickingFolder.current = true;
					void ( async () => {
						try {
							const folder = await connector.selectSiteFolder( '', { allowBlueprints: true } );
							if ( ! folder ) return;
							if ( folder.blueprint ) {
								pendingBlueprintSlot.set(
									createSelectedBlueprint(
										folder.blueprint,
										{ name: folder.name, size: 0 },
										folder.path
									)
								);
								openAddSite();
								return;
							}
							const sites = await connector.getSites();
							const match = await connector.findSamePath(
								sites.map( ( site ) => site.path ),
								folder.path
							);
							const existing = sites[ match ];
							if ( existing ) {
								openSite( existing );
								if ( ! existing.running && ! isSiteIncomplete( existing ) )
									startSite( existing.id );
								return;
							}
							const result = validateSelectedSitePath( folder, false );
							if ( result.error ) {
								toast.error( __( 'Couldn’t open the folder' ), { description: result.error } );
								return;
							}
							pendingSiteFolderSlot.set( folder );
							openAddSite();
						} catch ( error ) {
							toast.error( __( 'Couldn’t open the folder' ), {
								description: getErrorMessage( error ),
							} );
						} finally {
							pickingFolder.current = false;
						}
					} )();
				} );
			} ),
		[ connector, openAddSite, openSite, startSite ]
	);

	useEffect(
		() =>
			connector.onAddSite( ( payload ) => {
				if ( payload?.backup ) pendingBackupSlot.set( payload.backup );
				if ( payload?.ssh ) pendingSshSiteSlot.set( payload.ssh );
				openAddSite( payload?.ssh ? 'connect' : 'create' );
			} ),
		[ connector, openAddSite ]
	);
	useEffect(
		() =>
			connector.onOpenSite( ( { siteId } ) => {
				void queryClient
					.fetchQuery( { queryKey: SITES_QUERY_KEY, queryFn: () => connector.getSites() } )
					.then( ( sites ) => {
						const site = sites.find( ( candidate ) => candidate.id === siteId );
						if ( site ) {
							openSite( site );
							if ( ! site.running && ! isSiteIncomplete( site ) ) {
								startSite( site.id );
							}
						} else {
							toast.error( __( 'This site is no longer available in WordPress Studio.' ) );
						}
					} )
					.catch( () => toast.error( __( 'WordPress Studio could not open the site.' ) ) );
			} ),
		[ connector, openSite, queryClient, startSite ]
	);
	// Opens the Pull view of the local site connected to the remote one, or sets up a new
	// local site for it. Either way, the user starts the pull.
	useEffect(
		() =>
			connector.onPullSite( ( { remoteSiteId } ) => {
				void ( async () => {
					const [ snapshots, connected, sites ] = await Promise.all( [
						connector.getSnapshots().catch( () => [] ),
						connector.getRemoteSites( 'wpcom' ).catch( () => [] ),
						queryClient.fetchQuery( {
							queryKey: SITES_QUERY_KEY,
							queryFn: () => connector.getSites(),
						} ),
					] );
					const findSite = ( siteId?: string ) => sites.find( ( site ) => site.id === siteId );

					// A preview opens on the local site it was pushed from or pulled into, which is
					// brought up to date with it when only the preview changed since.
					const snapshot = snapshots.find(
						( item ) => item.atomicSiteId === remoteSiteId && findSite( item.localSiteId )
					);
					const previewSite = findSite( snapshot?.localSiteId );
					if ( snapshot && previewSite ) {
						const { localChanged, previewChanged } = await connector
							.getPreviewStatus( getSnapshotHostname( snapshot ) )
							.catch( () => ( { localChanged: null, previewChanged: null } ) );
						if ( previewChanged && localChanged === false ) {
							pullSite( { provider: 'wpcom', siteId: previewSite.id, remoteSiteId } );
						} else if ( previewChanged ) {
							toast.info( __( 'Your preview has changes' ), {
								description: __( 'Using the preview will replace any edits on your local site.' ),
								action: {
									label: __( 'Use preview version' ),
									onClick: () =>
										pullSite( { provider: 'wpcom', siteId: previewSite.id, remoteSiteId } ),
								},
							} );
						} else if ( localChanged ) {
							toast.info( __( 'Your local site has unpublished changes' ), {
								action: {
									label: __( 'Update preview' ),
									onClick: () =>
										publishPreview( {
											siteId: previewSite.id,
											existingHostname: getSnapshotHostname( snapshot ),
										} ),
								},
							} );
						}
						openSite( previewSite );
						return;
					}

					const localSiteIds = new Set(
						connected
							.filter( ( remote ) => remote.id === remoteSiteId )
							.map( ( remote ) => remote.localSiteId )
					);
					const site = sites.find( ( candidate ) => localSiteIds.has( candidate.id ) );
					if ( site ) {
						requestHeaderPanel( {
							panel: 'publish',
							siteId: site.id,
							view: 'pull',
							provider: 'wpcom',
							remoteSiteId,
						} );
						openSite( site );
						return;
					}
					pendingRemoteSiteSlot.set( { remoteSiteId } );
					openAddSite( 'connect' );
				} )().catch( () => toast.error( __( 'WordPress Studio could not open the site.' ) ) );
			} ),
		[ connector, openAddSite, openSite, queryClient, pullSite, publishPreview ]
	);
	useEffect(
		() =>
			connector.onAddSiteWithBlueprint( ( { blueprint, source } ) => {
				const name =
					( source && new URL( source ).pathname.split( '/' ).pop() ) || 'blueprint.json';
				pendingBlueprintSlot.set( {
					...createSelectedBlueprint( blueprint, { name, size: 0 }, source ?? blueprint ),
					fromLink: true,
				} );
				openAddSite();
			} ),
		[ connector, openAddSite ]
	);
	useEffect(
		() =>
			connector.onOpenSettings( ( { settingId } ) =>
				settingId
					? openSettings( resolveSettingsLink( settingId ), undefined, settingId )
					: openSettings()
			),
		[ connector, openSettings ]
	);
}
