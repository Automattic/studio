import { Button, Input, Spinner } from '@studio/ds';
import { PlusIcon } from '@studio/ds/icons';
import { useMediaQuery } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { useContext, useId, useState, type ReactNode } from 'react';
import { useWorkspaceSiteLists } from '@/data/queries/use-live-sites';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { getSiteType, siteIcons } from '@/data/site-environment';
import { useOpenSite } from '@/data/use-open-site';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import {
	LiveSiteMenuItems,
	useLiveSiteActions,
	useOpenAddSite,
	useSiteActions,
	useSiteSectionMenu,
} from '@/features/sites';
import { createSiteRows, groupSiteRows, type SiteEntry } from '../site-list/sidebar-collections';
import { SidebarOrganizationContext } from '../site-list/sidebar-organization';
import { MIN_ITEMS_FOR_SEARCH } from '../site-list/site-filters';
import { getSiteRowName, useOrderedWorkspaceSites } from '../site-list/site-order';
import { LocalRowMenuItems, SiteRowActionsMenu, SiteRowMenu } from '../site-list/site-row-menu';
import { WorkspaceHeader } from '../workspace-header';
import styles from './style.module.css';

type RowProps = { entry: SiteEntry; onOpen: () => void; personal: boolean };

function SiteRow( {
	entry,
	onOpen,
	actions,
	items,
	dialogs,
}: RowProps & {
	actions: ReturnType< typeof useSiteActions > | ReturnType< typeof useLiveSiteActions >;
	items: ( close: () => void ) => ReactNode;
	dialogs: ReactNode;
} ) {
	const [ menu, setMenu ] = useState< 'context' | 'actions' | null >( null );
	const { site } = entry.primary;
	const name = getSiteRowName( site );
	const description =
		entry.places.length > 1
			? __( 'Live and Local' )
			: site.liveRemote
			? __( 'Live' )
			: __( 'Local' );
	const descriptionId = useId();
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	return (
		<li className={ styles.row }>
			<div className={ styles.rowControls }>
				<SiteRowMenu
					actions={ actions }
					open={ menu === 'context' }
					onOpenChange={ ( open ) => setMenu( open ? 'context' : null ) }
					trigger={
						<Button
							variant="ghost"
							className={ styles.site }
							onClick={ onOpen }
							aria-label={ name }
							aria-describedby={ descriptionId }
						>
							<SiteIcon data-icon="inline-start" />
							<span className={ styles.label }>
								<span>{ name }</span>
								<span id={ descriptionId } className={ styles.description }>
									{ description }
								</span>
							</span>
						</Button>
					}
				>
					{ items( () => setMenu( null ) ) }
				</SiteRowMenu>
				<span className={ styles.actions }>
					<SiteRowActionsMenu
						actions={ actions }
						open={ menu === 'actions' }
						onOpenChange={ ( open ) => setMenu( open ? 'actions' : null ) }
					>
						{ items( () => setMenu( null ) ) }
					</SiteRowActionsMenu>
				</span>
			</div>
			{ dialogs }
		</li>
	);
}

function LocalRow( props: RowProps ) {
	const actions = useSiteActions( props.entry.primary.site, { onStart: props.onOpen } );
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( actions.site.id, actions.pinned );
	return (
		<SiteRow
			{ ...props }
			actions={ actions }
			items={ ( close ) => (
				<LocalRowMenuItems
					actions={ actions }
					closeMenu={ close }
					sectionMenu={ props.personal ? sectionMenu : null }
				/>
			) }
			dialogs={
				<>
					{ actions.dialogs }
					{ sectionDialog }
				</>
			}
		/>
	);
}

function LiveRow( props: RowProps ) {
	const actions = useLiveSiteActions( props.entry.primary.site );
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( actions.site.id, actions.pinned );
	return (
		<SiteRow
			{ ...props }
			actions={ actions }
			items={ () => (
				<LiveSiteMenuItems
					actions={ actions }
					sectionMenu={ props.personal ? sectionMenu : null }
				/>
			) }
			dialogs={
				<>
					{ actions.inviteDialog }
					{ actions.renameDialog }
					{ actions.removeDialog }
					{ sectionDialog }
				</>
			}
		/>
	);
}

export function SitesScreen() {
	const organization = useContext( SidebarOrganizationContext );
	const { local, live } = useWorkspaceSiteLists();
	const sites = useOrderedWorkspaceSites( local.data, live.data );
	const siteIds = organization?.siteIds;
	const entries = groupSiteRows(
		createSiteRows(
			siteIds ? sites.filter( ( site ) => siteIds.has( site.id ) ) : sites,
			undefined
		),
		organization?.connections ?? []
	);
	const loading = local.isLoading || live.isPending || organization?.connectionsLoading;
	const failed = local.isError || live.isError || organization?.connectionsError;
	const [ search, setSearch ] = useState( '' );
	const showSearch = entries.length >= MIN_ITEMS_FOR_SEARCH;
	const term = showSearch ? search.trim().toLocaleLowerCase() : '';
	const visible = entries.filter( ( entry ) =>
		entry.places.some( ( { site } ) => getSiteRowName( site ).toLocaleLowerCase().includes( term ) )
	);
	const openAddSite = useOpenAddSite();
	const openSite = useOpenSite();
	const preview = useSessionPreviewActions();
	const narrow = useMediaQuery( NARROW_WORKSPACE_QUERY );

	return (
		<>
			<WorkspaceHeader />
			<section className={ styles.screen } aria-labelledby="workspace-sites-title">
				<div className={ styles.content }>
					<div className={ styles.heading }>
						<h1 id="workspace-sites-title">{ __( 'Sites' ) }</h1>
						<Button variant="accent" onClick={ () => openAddSite() }>
							<PlusIcon data-icon="inline-start" />
							{ __( 'Add site' ) }
						</Button>
					</div>
					{ showSearch && (
						<Input
							type="search"
							aria-label={ __( 'Search sites' ) }
							placeholder={ __( 'Search sites' ) }
							value={ search }
							onChange={ ( event ) => setSearch( event.target.value ) }
						/>
					) }
					{ failed && (
						<p role="alert" className={ styles.description }>
							{ __( 'Couldn’t load sites.' ) }
						</p>
					) }
					{ loading ? (
						<p role="status" className={ styles.status }>
							<Spinner aria-hidden="true" />
							{ __( 'Loading sites…' ) }
						</p>
					) : visible.length ? (
						<ul className={ styles.list }>
							{ visible.map( ( entry ) => {
								const { site } = entry.primary;
								const Row = site.liveRemote ? LiveRow : LocalRow;
								return (
									<Row
										key={ entry.id }
										entry={ entry }
										personal={ ! siteIds }
										onOpen={ () => {
											if ( narrow ) preview?.setOpen( true, { siteId: site.id } );
											openSite( site );
										} }
									/>
								);
							} ) }
						</ul>
					) : term || ! failed ? (
						<p role="status" className={ styles.description }>
							{ term ? __( 'No matching sites' ) : __( 'No sites yet' ) }
						</p>
					) : null }
				</div>
			</section>
		</>
	);
}
