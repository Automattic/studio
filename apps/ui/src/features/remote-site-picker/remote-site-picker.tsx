import {
	Button,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	PreviewFrame,
	PreviewImage,
	Skeleton,
} from '@studio/ds';
import { ExternalLinkIcon, RotateCwIcon, SearchIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState, Fragment, type ReactNode } from 'react';
import styles from './style.module.css';

export function getRemoteSiteScreenshot( url: string ): string {
	return `https://s0.wp.com/mshots/v1/${ encodeURIComponent( url ) }?w=600&h=400`;
}

export function RemoteSiteCard( {
	name,
	url,
	icon,
	description,
	badges,
	disabled,
	onSelect,
	onOpen,
	children,
}: {
	name: string;
	url: string;
	icon?: ReactNode;
	description?: string;
	badges?: ReactNode;
	disabled?: boolean;
	onSelect: () => void;
	onOpen?: () => void;
	children?: ReactNode;
} ) {
	const selectButton = (
		<Button
			layout="row"
			className={ styles.siteRow }
			aria-description={ description }
			disabled={ disabled }
			onClick={ onSelect }
		>
			{ icon ?? (
				<PreviewFrame className={ styles.siteThumb }>
					<PreviewImage src={ getRemoteSiteScreenshot( url ) } alt="" />
				</PreviewFrame>
			) }
			<span className={ styles.siteText }>
				<span className={ styles.siteName }>{ name }</span>
				<span className={ styles.siteUrl }>{ url.replace( /^https?:\/\//, '' ) }</span>
			</span>
			<span className={ styles.badges }>{ badges }</span>
		</Button>
	);
	return (
		<li className={ styles.site }>
			{ onOpen ? (
				<div className={ styles.siteRowWithLink }>
					{ selectButton }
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
				selectButton
			) }
			{ children }
		</li>
	);
}

// Varied widths, so the placeholder rows read as a list of different sites.
const SKELETON_ROWS = [
	{ name: '45%', url: '30%' },
	{ name: '25%', url: '65%' },
	{ name: '35%', url: '60%' },
	{ name: '40%', url: '45%' },
];

/**
 * Stands in for `RemoteSitePicker` while its sites load, in the same layout.
 * `compact` matches the picker's `compactControls`, with provider logos and
 * an open link on each row.
 */
export function RemoteSitePickerSkeleton( {
	label,
	compact = false,
}: {
	label: string;
	compact?: boolean;
} ) {
	return (
		<div
			role="status"
			aria-label={ label }
			className={ compact ? styles.compactSections : styles.sections }
		>
			<div className={ compact ? styles.compactControls : styles.siteControls } aria-hidden="true">
				<Skeleton className={ styles.skeletonSearch } />
				<Skeleton className={ compact ? styles.skeletonIconButton : styles.skeletonLinks } />
			</div>
			<div className={ styles.section } aria-hidden="true">
				{ ! compact && (
					<div className={ styles.skeletonHeader }>
						<Skeleton className={ styles.skeletonText } style={ { width: '35%' } } />
						<Skeleton className={ styles.skeletonText } style={ { width: '55%' } } />
					</div>
				) }
				<ul className={ styles.siteList }>
					{ SKELETON_ROWS.map( ( row, index ) => (
						<li key={ index } className={ styles.skeletonRow }>
							<Skeleton className={ compact ? styles.skeletonLogo : styles.skeletonThumb } />
							<span className={ styles.siteText }>
								<Skeleton className={ styles.skeletonText } style={ { width: row.name } } />
								<Skeleton className={ styles.skeletonText } style={ { width: row.url } } />
							</span>
							<span className={ styles.badges }>
								<Skeleton className={ styles.skeletonBadge } />
								<Skeleton className={ styles.skeletonBadge } />
							</span>
							{ compact && <Skeleton className={ styles.skeletonLinkIcon } /> }
						</li>
					) ) }
				</ul>
			</div>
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
	help,
	availableDescription,
	compactControls = false,
}: {
	items: Item[];
	getKey: ( item: Item ) => string | number;
	getSearchText: ( item: Item ) => string;
	isAvailable: ( item: Item ) => boolean;
	renderItem: ( item: Item ) => ReactNode;
	refreshing: boolean;
	disabled?: boolean;
	onRefresh: () => void;
	help?: ReactNode;
	availableDescription?: string;
	compactControls?: boolean;
} ) {
	const [ query, setQuery ] = useState( '' );
	const filtered = items.filter( ( item ) =>
		getSearchText( item ).toLowerCase().includes( query.trim().toLowerCase() )
	);
	const sections = [
		{
			key: 'available',
			title: availableDescription ? __( 'Available to connect' ) : undefined,
			description: availableDescription,
			items: filtered.filter( isAvailable ),
		},
		{
			key: 'unavailable',
			title: __( 'Unavailable' ),
			description: __( 'These sites cannot currently be connected to WordPress Studio.' ),
			items: filtered.filter( ( item ) => ! isAvailable( item ) ),
		},
	];
	return (
		<div className={ compactControls ? styles.compactSections : styles.sections }>
			<div className={ compactControls ? styles.compactControls : styles.siteControls }>
				{ ( compactControls || items.length !== 1 || query.trim() ) && (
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
				{ compactControls ? (
					<IconButton
						variant="outline"
						icon={ <RotateCwIcon /> }
						label={ refreshing ? __( 'Refreshing…' ) : __( 'Refresh list' ) }
						disabled={ disabled || refreshing }
						onClick={ onRefresh }
					/>
				) : (
					<div className={ styles.helperLinks }>
						<Button
							type="button"
							variant="ghost"
							disabled={ disabled || refreshing }
							onClick={ onRefresh }
						>
							{ refreshing ? __( 'Refreshing…' ) : __( 'Refresh list' ) }
						</Button>
						{ help && (
							<>
								<span aria-hidden="true">·</span>
								{ help }
							</>
						) }
					</div>
				) }
			</div>
			{ filtered.length === 0 ? (
				<div className={ styles.state } role="status">
					<p>
						{ sprintf(
							/* translators: %s is the site search query. */
							__( 'No sites match “%s”.' ),
							query
						) }
					</p>
				</div>
			) : (
				<div className={ styles.sections }>
					{ sections.map(
						( section ) =>
							section.items.length > 0 && (
								<section key={ section.key } className={ styles.section }>
									{ section.title && (
										<div className={ styles.sectionHeader }>
											<h2>{ section.title }</h2>
											<p>{ section.description }</p>
										</div>
									) }
									<ul className={ styles.siteList }>
										{ section.items.map( ( item ) => (
											<Fragment key={ getKey( item ) }>{ renderItem( item ) }</Fragment>
										) ) }
									</ul>
								</section>
							)
					) }
				</div>
			) }
		</div>
	);
}
