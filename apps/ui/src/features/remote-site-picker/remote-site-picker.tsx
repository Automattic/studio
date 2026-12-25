import {
	Button,
	FieldGroup,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Skeleton,
} from '@studio/ds';
import { ChevronRightIcon, RotateCwIcon, SearchIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { Fragment, useCallback, useRef, type ReactNode } from 'react';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { siteAddress } from '@/data/site-environment';
import { getRemoteSiteScreenshot, SiteIdentity } from '@/features/site-card';
import styles from './style.module.css';
import type { ProviderSites, SitesProviderId } from '@studio/providers';

export function RemoteSiteCard( {
	site,
	fallback,
	trailing,
	expanded,
	disabled,
	onSelect,
	children,
}: {
	site: ProviderSites[ SitesProviderId ];
	fallback?: ReactNode;
	trailing?: ReactNode;
	expanded?: boolean;
	disabled?: boolean;
	onSelect: () => void;
	children?: ReactNode;
} ) {
	return (
		<li className={ styles.site }>
			<Button
				layout="row"
				variant="ghost"
				className={ styles.siteRow }
				aria-expanded={ expanded }
				highlightOnToggle={ false }
				disabled={ disabled }
				onClick={ onSelect }
			>
				<SiteIdentity
					title={ getRemoteSiteName( site ) }
					description={ siteAddress( site.url ) }
					thumbnailUrl={ getRemoteSiteScreenshot( site ) }
					fallback={ fallback }
				/>
				{ trailing && <span className={ styles.siteDetails }>{ trailing }</span> }
				{ ! disabled && <ChevronRightIcon className={ styles.siteChevron } /> }
			</Button>
			{ children }
		</li>
	);
}

function RemoteSiteList( { children, loading }: { children: ReactNode; loading?: boolean } ) {
	return (
		<FieldGroup variant="settings" className={ styles.siteGroup }>
			<ul className={ styles.siteList } aria-hidden={ loading }>
				{ children }
			</ul>
		</FieldGroup>
	);
}

const SKELETON_ROWS = [
	{ name: '45%', url: '30%' },
	{ name: '25%', url: '65%' },
	{ name: '35%', url: '60%' },
	{ name: '40%', url: '45%' },
];

function SkeletonRows() {
	return (
		<RemoteSiteList loading>
			{ SKELETON_ROWS.map( ( row ) => (
				<li key={ row.name } className={ styles.skeletonRow }>
					<Skeleton className={ styles.skeletonThumbnail } />
					<span className={ styles.skeletonLabels }>
						<Skeleton className={ styles.skeletonText } style={ { width: row.name } } />
						<Skeleton className={ styles.skeletonText } style={ { width: row.url } } />
					</span>
				</li>
			) ) }
		</RemoteSiteList>
	);
}

export function RemoteSitePicker< Item >( {
	items,
	getKey,
	getSearchText,
	isAvailable,
	renderItem,
	refreshing,
	disabled,
	onRefresh,
	query,
	onQueryChange,
	empty,
	action,
	description,
	notice: noticeContent,
	loadingLabel,
}: {
	items: Item[];
	getKey: ( item: Item ) => string | number;
	getSearchText: ( item: Item ) => string;
	isAvailable?: ( item: Item ) => boolean;
	renderItem: ( item: Item ) => ReactNode;
	refreshing: boolean;
	disabled?: boolean;
	onRefresh: () => void;
	query: string;
	onQueryChange: ( query: string ) => void;
	empty: ReactNode;
	action?: ReactNode;
	// A line under the search, about the list as a whole.
	description?: ReactNode;
	notice?: ReactNode;
	loadingLabel?: string;
} ) {
	const needle = query.trim().toLowerCase();
	const filtered = items.filter( ( item ) =>
		getSearchText( item ).toLowerCase().includes( needle )
	);
	const available = isAvailable ? filtered.filter( isAvailable ) : filtered;
	const unavailable = isAvailable ? filtered.filter( ( item ) => ! isAvailable( item ) ) : [];
	const renderList = ( entries: Item[] ) => (
		<RemoteSiteList>
			{ entries.map( ( item ) => (
				<Fragment key={ getKey( item ) }>{ renderItem( item ) }</Fragment>
			) ) }
		</RemoteSiteList>
	);

	const search = useRef< HTMLInputElement >( null );
	const refresh = useRef< HTMLButtonElement >( null );
	const restoreFocus = useCallback( ( element: HTMLDivElement | null ) => {
		if ( ! element ) return;
		return () => {
			if ( element.contains( document.activeElement ) ) {
				queueMicrotask(
					() => ( search.current ?? refresh.current )?.focus( { preventScroll: true } )
				);
			}
		};
	}, [] );
	const showSearch = items.length > 1 || !! query;
	const notice = noticeContent && (
		<div ref={ restoreFocus } className={ styles.notice }>
			{ noticeContent }
		</div>
	);
	const results = (
		<>
			{ items.length === 0
				? empty
				: filtered.length === 0 && (
						<p className={ styles.state } role="status">
							{ sprintf(
								/* translators: %s is the site search query. */
								__( 'No sites match “%s”.' ),
								query.trim()
							) }
						</p>
				  ) }
			{ available.length > 0 && renderList( available ) }
			{ unavailable.length > 0 && (
				<section className={ styles.unavailable }>
					<div className={ styles.sectionHeader }>
						<h2>{ __( 'Unavailable' ) }</h2>
						<p>{ __( 'These sites cannot currently be connected to WordPress Studio.' ) }</p>
					</div>
					{ renderList( unavailable ) }
				</section>
			) }
		</>
	);

	return (
		<div className={ styles.picker }>
			<div className={ styles.toolbar }>
				{ showSearch ? (
					<InputGroup className={ styles.search }>
						<InputGroupAddon>
							<SearchIcon />
						</InputGroupAddon>
						<InputGroupInput
							ref={ search }
							type="search"
							aria-label={ __( 'Search sites' ) }
							placeholder={ __( 'Search sites' ) }
							value={ query }
							onChange={ ( event ) => onQueryChange( event.target.value ) }
						/>
					</InputGroup>
				) : notice ? (
					notice
				) : loadingLabel ? (
					<Skeleton aria-hidden="true" className={ styles.skeletonSearch } />
				) : null }
				<div className={ styles.toolbarActions }>
					{ action }
					<Button
						ref={ refresh }
						variant="outline"
						className={ styles.refresh }
						loading={ refreshing }
						loadingAnnouncement={ __( 'Refreshing…' ) }
						disabled={ disabled }
						onClick={ onRefresh }
					>
						{ ! refreshing && <RotateCwIcon data-icon="inline-start" /> }
						<span className={ styles.refreshLabel }>{ __( 'Refresh' ) }</span>
					</Button>
				</div>
			</div>
			{ description }
			{ showSearch && notice }
			{ loadingLabel ? (
				<div role="status" aria-label={ loadingLabel }>
					<SkeletonRows />
				</div>
			) : (
				results
			) }
		</div>
	);
}
