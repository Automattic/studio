import {
	Button,
	FieldGroup,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Skeleton,
} from '@studio/ds';
import {
	ChevronDownIcon,
	ChevronRightIcon,
	ExternalLinkIcon,
	RotateCwIcon,
	SearchIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { Fragment, useCallback, useRef, useState, type ReactNode } from 'react';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { siteAddress } from '@/data/site-environment';
import { getRemoteSiteScreenshot, SiteIdentity } from '@/features/site-card';
import styles from './style.module.css';
import type { ProviderSites, SitesProviderId } from '@studio/providers';

export function RemoteSiteCard( {
	site,
	fallback,
	trailing,
	description,
	plain = false,
	expanded,
	disabled,
	onSelect,
	onOpen,
	children,
}: {
	site: ProviderSites[ SitesProviderId ];
	fallback?: ReactNode;
	trailing?: ReactNode;
	description?: string;
	plain?: boolean;
	expanded?: boolean;
	disabled?: boolean;
	onSelect: () => void;
	onOpen?: () => void;
	children?: ReactNode;
} ) {
	const name = getRemoteSiteName( site );
	const row = (
		<Button
			layout="row"
			variant={ plain ? 'ghost' : 'outline' }
			className={ clsx( styles.siteRow, plain && styles.plainSiteRow ) }
			aria-description={ description }
			aria-expanded={ expanded }
			highlightOnToggle={ false }
			disabled={ disabled }
			onClick={ onSelect }
		>
			<SiteIdentity
				title={ name }
				description={ siteAddress( site.url ) }
				thumbnailUrl={ getRemoteSiteScreenshot( site ) }
				fallback={ fallback }
			/>
			{ trailing && <span className={ styles.siteDetails }>{ trailing }</span> }
			{ plain &&
				! disabled &&
				( expanded ? (
					<ChevronDownIcon className={ styles.siteChevron } />
				) : (
					<ChevronRightIcon className={ styles.siteChevron } />
				) ) }
		</Button>
	);

	return (
		<li className={ styles.site }>
			{ onOpen ? (
				<div className={ styles.siteRowWithLink }>
					{ row }
					<IconButton
						icon={ <ExternalLinkIcon /> }
						label={ sprintf(
							/* translators: %s: the site name. */
							__( 'Open %s' ),
							name
						) }
						onClick={ onOpen }
					/>
				</div>
			) : (
				row
			) }
			{ children }
		</li>
	);
}

function RemoteSiteList( {
	grouped,
	children,
	loading,
}: {
	grouped?: boolean;
	children: ReactNode;
	loading?: boolean;
} ) {
	const list = (
		<ul
			className={ clsx( styles.siteList, grouped && styles.groupedList ) }
			aria-hidden={ loading }
		>
			{ children }
		</ul>
	);

	return grouped ? (
		<FieldGroup variant="settings" className={ styles.siteGroup }>
			{ list }
		</FieldGroup>
	) : (
		list
	);
}

const SKELETON_ROWS = [
	{ name: '45%', url: '30%' },
	{ name: '25%', url: '65%' },
	{ name: '35%', url: '60%' },
	{ name: '40%', url: '45%' },
];

function SkeletonRows( { plain = false }: { plain?: boolean } ) {
	return (
		<RemoteSiteList grouped={ plain } loading>
			{ SKELETON_ROWS.map( ( row ) => (
				<li
					key={ row.name }
					className={ clsx( styles.skeletonRow, plain && styles.plainSkeletonRow ) }
				>
					<Skeleton className={ styles.skeletonThumbnail } />
					<span className={ styles.skeletonLabels }>
						<Skeleton className={ styles.skeletonText } style={ { width: row.name } } />
						<Skeleton className={ styles.skeletonText } style={ { width: row.url } } />
					</span>
					{ ! plain && (
						<>
							<span className={ styles.siteDetails }>
								<Skeleton className={ styles.skeletonBadge } />
								<Skeleton className={ styles.skeletonBadge } />
							</span>
							<Skeleton className={ styles.skeletonLinkIcon } />
						</>
					) }
				</li>
			) ) }
		</RemoteSiteList>
	);
}

export function RemoteSitePickerSkeleton( { label }: { label: string } ) {
	return (
		<div className={ styles.picker }>
			<div className={ styles.toolbar } role="status" aria-label={ label }>
				<Skeleton aria-hidden="true" className={ styles.skeletonSearch } />
				<Skeleton aria-hidden="true" className={ styles.skeletonIconButton } />
			</div>
			<SkeletonRows />
		</div>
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
	connect,
}: {
	items: Item[];
	getKey: ( item: Item ) => string | number;
	getSearchText: ( item: Item ) => string;
	isAvailable?: ( item: Item ) => boolean;
	renderItem: ( item: Item ) => ReactNode;
	refreshing: boolean;
	disabled?: boolean;
	onRefresh: () => void;
	connect?: {
		query: string;
		onQueryChange: ( query: string ) => void;
		empty: ReactNode;
		action?: ReactNode;
		notice?: ReactNode;
		loadingLabel?: string;
	};
} ) {
	const [ localQuery, setLocalQuery ] = useState( '' );
	const query = connect?.query ?? localQuery;
	const setQuery = connect?.onQueryChange ?? setLocalQuery;
	const needle = query.trim().toLowerCase();
	const filtered = items.filter( ( item ) =>
		getSearchText( item ).toLowerCase().includes( needle )
	);
	const available = isAvailable ? filtered.filter( isAvailable ) : filtered;
	const unavailable = isAvailable ? filtered.filter( ( item ) => ! isAvailable( item ) ) : [];
	const renderList = ( entries: Item[] ) => (
		<RemoteSiteList grouped={ !! connect }>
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
	const showSearch = ! connect || items.length > 1 || !! query;
	const notice = connect?.notice && (
		<div ref={ restoreFocus } className={ styles.notice }>
			{ connect.notice }
		</div>
	);
	const results = (
		<>
			{ items.length === 0 && connect
				? connect.empty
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
			<div className={ clsx( styles.toolbar, connect && styles.connectToolbar ) }>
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
							onChange={ ( event ) => setQuery( event.target.value ) }
						/>
					</InputGroup>
				) : notice ? (
					notice
				) : connect.loadingLabel ? (
					<Skeleton aria-hidden="true" className={ styles.skeletonSearch } />
				) : null }
				{ connect ? (
					<div className={ styles.toolbarActions }>
						{ connect.action }
						<Button
							ref={ refresh }
							variant="outline"
							loading={ refreshing }
							loadingAnnouncement={ __( 'Refreshing…' ) }
							disabled={ disabled }
							onClick={ onRefresh }
						>
							{ ! refreshing && <RotateCwIcon data-icon="inline-start" /> }
							{ __( 'Refresh' ) }
						</Button>
					</div>
				) : (
					<IconButton
						variant="outline"
						icon={ <RotateCwIcon /> }
						label={ refreshing ? __( 'Refreshing…' ) : __( 'Refresh list' ) }
						disabled={ disabled || refreshing }
						onClick={ onRefresh }
					/>
				) }
			</div>
			{ showSearch && notice }
			{ connect?.loadingLabel ? (
				<div role="status" aria-label={ connect.loadingLabel }>
					<SkeletonRows plain />
				</div>
			) : (
				results
			) }
		</div>
	);
}
