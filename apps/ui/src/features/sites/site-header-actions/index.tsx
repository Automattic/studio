import { IconButton, Spinner } from '@studio/ds';
import { PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useInlineEndControlsInset } from '@/data/host/use-window-controls-inset';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import { useIsSiteStarting, useIsSiteStopping, useStopSiteAction } from '@/data/queries/use-sites';
import { useSiteLifecycleState } from '@/data/use-site-lifecycle-state';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import { LiveSiteStatus, PublishButton } from '@/features/site-delivery';
import styles from './style.module.css';
import { useSiteHeaderLayout, type SiteHeaderLayout } from './use-site-header-layout';
import type { SiteDetails } from '@/data/core';

interface SiteHeaderContextValue {
	// The header the actions sit over: the panel's, or the chat's while the
	// chat fills the workspace.
	host: 'chat' | 'panel' | null;
	layout: SiteHeaderLayout;
	actionsWidth: number;
	attachBrowserHeader: ( node: HTMLElement | null ) => void;
	attachActions: ( node: HTMLElement | null ) => void;
}

const SiteHeaderContext = createContext< SiteHeaderContextValue >( {
	host: null,
	layout: 'inline',
	actionsWidth: 0,
	attachBrowserHeader: () => undefined,
	attachActions: () => undefined,
} );

export const useSiteHeader = () => useContext( SiteHeaderContext );

/** Keeps delivery actions and their dialogs mounted while the panel layout changes. */
export function SiteHeaderActionsProvider( {
	host,
	children,
}: {
	host: 'chat' | 'panel';
	children: ReactNode;
} ) {
	const [ actions, attachActions ] = useState< HTMLElement | null >( null );
	const [ browserHeader, attachBrowserHeader ] = useState< HTMLElement | null >( null );
	const { layout, actionsWidth } = useSiteHeaderLayout( actions, browserHeader );

	return (
		<SiteHeaderContext.Provider
			value={ {
				host,
				layout,
				actionsWidth,
				attachBrowserHeader,
				attachActions,
			} }
		>
			{ children }
		</SiteHeaderContext.Provider>
	);
}

/** The room a header leaves for the site actions drawn over it. */
export function SiteHeaderSpace() {
	const { actionsWidth } = useSiteHeader();
	return <div className={ styles.space } style={ { width: actionsWidth } } />;
}

/** Site actions stay in one place as the panel opens and closes. */
export function SiteHeaderActions( { site }: { site: SiteDetails } ) {
	const { attachActions } = useSiteHeader();
	const inset = useInlineEndControlsInset();
	return (
		<div
			className={ styles.root }
			style={ { paddingInlineEnd: `calc( var( --band-inset ) + ${ inset }px )` } }
			data-site-header-actions
		>
			<div ref={ attachActions } className={ styles.actions }>
				<div data-site-header-delivery className={ styles.delivery }>
					{ isLiveSiteId( site.id ) ? (
						<LiveSiteStatus key={ site.id } site={ site } />
					) : (
						<LocalSiteActions site={ site } />
					) }
				</div>
			</div>
		</div>
	);
}

function LocalSiteActions( { site }: { site: SiteDetails } ) {
	const [ suppressCancelHover, setSuppressCancelHover ] = useState( false );
	const { mutate: start } = useStartSiteWithChat();
	const stop = useStopSiteAction();
	const isStarting = useIsSiteStarting( site.id );
	const isStopping = useIsSiteStopping( site.id );
	const { activity, starting, stoppingStart, canStopStart, visualRunning, visualBusy, disabled } =
		useSiteLifecycleState( site, isStarting, isStopping );
	// Publish already shows the spinner while a sync runs.
	const showBusy = visualBusy && activity?.kind !== 'pending';
	return (
		<>
			<span data-site-header-publish className={ styles.publish }>
				<PublishButton key={ site.id } site={ site } />
			</span>
			<IconButton
				className={ styles.lifecycle }
				icon={
					showBusy ? (
						<>
							<Spinner
								aria-hidden="true"
								className={ canStopStart ? styles.startSpinner : undefined }
							/>
							{ canStopStart && (
								<SquareIcon fill="currentColor" className={ styles.cancelStartIcon } />
							) }
						</>
					) : visualRunning ? (
						<SquareIcon fill="currentColor" />
					) : (
						<PlayIcon />
					)
				}
				label={
					stoppingStart
						? __( 'Stopping' )
						: starting && ! canStopStart
						? __( 'Starting site' )
						: visualRunning || canStopStart
						? __( 'Stop site' )
						: __( 'Start site' )
				}
				aria-busy={ showBusy || undefined }
				tooltipSide="bottom"
				disabled={ disabled }
				data-start-clicked={ ( suppressCancelHover && canStopStart ) || undefined }
				onPointerLeave={ () => setSuppressCancelHover( false ) }
				onBlur={ () => setSuppressCancelHover( false ) }
				onClick={ () => {
					setSuppressCancelHover( ! visualRunning && ! visualBusy );
					( site.running || canStopStart ? stop : start )( site.id );
				} }
			/>
		</>
	);
}
