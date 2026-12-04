import { useState } from 'react';
import { IconButton, Menu, Spinner } from '@studio/ds';
import { EllipsisVerticalIcon, PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useSiteLifecycleState } from '@/data/use-site-lifecycle-state';
import { SiteSectionSubmenu } from './custom-sections';
import { SiteMenuItems, type SiteActions } from '@/features/sites';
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
	const label = sprintf(
		visualRunning || canStopStart ? __( 'Stop %s' ) : __( 'Start %s' ),
		site.name
	);

	if ( site.running && ! actions.busy && ! isSyncPending ) {
		return (
			<Menu.Root modal={ false } open={ menuOpen } onOpenChange={ onMenuOpenChange }>
				<Menu.Trigger
					render={
						<IconButton
							variant="muted-ghost"
							size="compact"
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf( __( 'Actions for %s' ), site.name ) }
							tooltipLabel={ __( 'Site menu' ) }
							data-state="running"
							{ ...actions.shortcuts }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="start" { ...actions.shortcuts }>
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
		<IconButton
			className={ styles.statusButton }
			variant="muted-ghost"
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
				visualBusy && ! canStopStart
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
					<SquareIcon />
				) : (
					<PlayIcon size={ 14 } />
				)
			}
		/>
	);
}
