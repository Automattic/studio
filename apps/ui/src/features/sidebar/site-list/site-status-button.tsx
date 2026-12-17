import { useState } from 'react';
import { SidebarIconButton, Menu, Spinner } from '@studio/ds';
import { EllipsisVerticalIcon, PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useSiteLifecycleState } from '@/data/use-site-lifecycle-state';
import { getSiteDisplayName } from '@/data/site-display-name';
import { SiteMenuItems, SiteSectionSubmenu, type SiteActions } from '@/features/sites';
import { getSiteStatus, getSiteStatusName } from './site-status';
import styles from './style.module.css';

export function SiteStatusButton( {
	actions,
	isStarting,
	isStopping,
	menuOpen,
	onMenuOpenChange,
}: {
	actions: SiteActions;
	isStarting: boolean;
	isStopping: boolean;
	menuOpen: boolean;
	onMenuOpenChange: ( open: boolean ) => void;
} ) {
	const [ suppressCancelHover, setSuppressCancelHover ] = useState( false );
	const { site } = actions;
	const {
		activity,
		isSyncPending,
		operation,
		stoppingStart,
		canStopStart,
		visuallyStopped,
		visualBusy,
		visualRunning,
		disabled,
		startBlocked,
	} = useSiteLifecycleState( site, isStarting, isStopping );
	const status = getSiteStatus( site, isStarting, isStopping, operation );
	const statusName = isSyncPending
		? activity?.direction === 'import'
			? __( 'Importing backup' )
			: __( 'Syncing live site' )
		: stoppingStart
		? __( 'Stopping' )
		: getSiteStatusName( {
				running: site.running,
				starting: isStarting,
				stopping: isStopping,
				operation,
		  } );
	const blockedLabel =
		startBlocked && ! visualBusy
			? site.status === 'pulling'
				? __( 'Pull in progress. Finish the pull to start this site' )
				: __( 'Last pull failed. Pull again to start this site' )
			: null;
	const siteName = getSiteDisplayName( site.name );
	const label =
		blockedLabel ??
		sprintf( visualRunning || canStopStart ? __( 'Stop %s' ) : __( 'Start %s' ), siteName );

	if ( site.running && ! actions.busy && ! isSyncPending ) {
		return (
			<Menu.Root modal={ false } open={ menuOpen } onOpenChange={ onMenuOpenChange }>
				<Menu.Trigger
					render={
						<SidebarIconButton
							size="compact"
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf( __( 'Actions for %s' ), siteName ) }
							tooltipLabel={ __( 'Site menu' ) }
							data-state="running"
							{ ...actions.shortcuts }
						/>
					}
				/>
				<Menu.Popup aria-label={ siteName } { ...actions.shortcuts }>
					<SiteMenuItems
						closeMenu={ () => onMenuOpenChange( false ) }
						actions={ actions }
						inSidebar
						sectionMenu={ <SiteSectionSubmenu siteIds={ [ site.id ] } pinned={ actions.pinned } /> }
					/>
				</Menu.Popup>
			</Menu.Root>
		);
	}

	return (
		<SidebarIconButton
			className={ styles.statusButton }
			size="compact"
			label={ visualBusy && ! canStopStart ? statusName : label }
			aria-busy={ visualBusy || undefined }
			disabled={ disabled }
			data-state={ visuallyStopped ? 'stopped' : status }
			data-start-clicked={ ( suppressCancelHover && canStopStart ) || undefined }
			onPointerLeave={ () => setSuppressCancelHover( false ) }
			onBlur={ () => setSuppressCancelHover( false ) }
			onClick={ () => {
				setSuppressCancelHover( ! visualRunning && ! visualBusy );
				if ( canStopStart ) actions.stop( [ site ] );
				else actions.toggleRunning();
			} }
			tooltipLabel={
				blockedLabel
					? blockedLabel
					: visualBusy && ! canStopStart
					? statusName
					: visualRunning || canStopStart
					? __( 'Stop site' )
					: __( 'Start site' )
			}
			icon={
				visualBusy ? (
					<>
						<Spinner
							aria-hidden="true"
							className={ canStopStart ? styles.startSpinner : undefined }
						/>
						{ canStopStart && <SquareIcon className={ styles.cancelStartIcon } /> }
					</>
				) : visualRunning ? (
					<SquareIcon className={ styles.stopSiteIcon } />
				) : (
					<PlayIcon size={ 14 } />
				)
			}
		/>
	);
}
