import {
	Button,
	FieldGroup,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Skeleton,
} from '@studio/ds';
import { ChevronRightIcon, ExternalLinkIcon, RotateCwIcon, SearchIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { Fragment, useState, type ReactNode } from 'react';
import styles from './style.module.css';

export function getRemoteSiteScreenshot( url: string ): string {
	return `https://s0.wp.com/mshots/v1/${ encodeURIComponent( url ) }?w=600&h=400`;
}

export function RemoteSiteCard( {
	name,
	url,
	leading,
	trailing,
	description,
	plain = false,
	disabled,
	onSelect,
	onOpen,
	children,
}: {
	name: string;
	url: string;
	leading?: ReactNode;
	trailing?: ReactNode;
	description?: string;
	plain?: boolean;
	disabled?: boolean;
	onSelect: () => void;
	onOpen?: () => void;
	children?: ReactNode;
} ) {
	const rowClassName = clsx( styles.siteRow, plain && styles.plainSiteRow );
	const identity = (
		<>
			{ leading }
			<span className={ styles.siteText }>
				<span className={ styles.siteName }>{ name }</span>
				<span className={ styles.siteUrl }>{ url.replace( /^https?:\/\//, '' ) }</span>
			</span>
			{ trailing && <span className={ styles.siteDetails }>{ trailing }</span> }
		</>
	);
	const row = (
		<Button
			layout="row"
			variant={ plain ? 'ghost' : 'outline' }
			className={ rowClassName }
			aria-description={ description }
			disabled={ disabled }
			onClick={ onSelect }
		>
			{ identity }
			{ plain && ! disabled && <ChevronRightIcon className={ styles.siteChevron } /> }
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

export function RemoteSitePickerSkeleton( {
	label,
	plain = false,
}: {
	label: string;
	plain?: boolean;
} ) {
	return (
		<div className={ styles.picker }>
			<div
				className={ clsx( styles.toolbar, plain && styles.connectToolbar ) }
				role="status"
				aria-label={ label }
			>
				<Skeleton aria-hidden="true" className={ styles.skeletonSearch } />
				<Skeleton aria-hidden="true" className={ styles.skeletonIconButton } />
			</div>
			<RemoteSiteList grouped={ plain } loading>
				{ SKELETON_ROWS.map( ( row ) => (
					<li
						key={ row.name }
						className={ clsx( styles.skeletonRow, plain && styles.plainSkeletonRow ) }
					>
						{ ! plain && <Skeleton className={ styles.skeletonLogo } /> }
						<span className={ styles.siteText }>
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
				{ ( ! connect || items.length > 1 || needle ) && (
					<InputGroup className={ styles.search }>
						<InputGroupAddon>
							<SearchIcon />
						</InputGroupAddon>
						<InputGroupInput
							type="search"
							aria-label={ __( 'Search sites' ) }
							placeholder={ __( 'Search sites' ) }
							value={ query }
							onChange={ ( event ) => setQuery( event.target.value ) }
						/>
					</InputGroup>
				) }
				{ connect ? (
					<Button
						variant="outline"
						loading={ refreshing }
						loadingAnnouncement={ __( 'Refreshing…' ) }
						disabled={ disabled }
						onClick={ onRefresh }
					>
						{ ! refreshing && <RotateCwIcon data-icon="inline-start" /> }
						{ __( 'Refresh list' ) }
					</Button>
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
			{ results }
		</div>
	);
}
