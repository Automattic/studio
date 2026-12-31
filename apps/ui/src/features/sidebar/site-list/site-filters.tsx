import { Menu, SidebarIconButton } from '@studio/ds';
import { FilterIcon, RotateCcwIcon, SearchIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef } from 'react';
import type { SiteFilter } from '@/data/use-sidebar-view';
import styles from './style.module.css';

export const MIN_ITEMS_FOR_SEARCH = 5;

function getSiteFilterLabel( filter: SiteFilter ) {
	switch ( filter ) {
		case 'local':
			return __( 'Local' );
		case 'preview':
			return __( 'Previews' );
		case 'live':
			return __( 'Live' );
		case 'all':
			return __( 'All sites' );
	}
}

type SiteFilterProps = {
	filter: SiteFilter;
	onChange: ( filter: SiteFilter ) => void;
};

function SiteFilterItems( { filter, onChange }: SiteFilterProps ) {
	return (
		<>
			{ filter !== 'all' && (
				<>
					<Menu.Item onClick={ () => onChange( 'all' ) }>
						<RotateCcwIcon />
						{ __( 'Reset filter' ) }
					</Menu.Item>
					<Menu.Separator />
				</>
			) }
			<Menu.RadioGroup aria-label={ __( 'Filter by' ) } value={ filter } onValueChange={ onChange }>
				{ filter === 'all' && (
					<Menu.RadioItem value="all">{ getSiteFilterLabel( 'all' ) }</Menu.RadioItem>
				) }
				<Menu.RadioItem value="local">{ getSiteFilterLabel( 'local' ) }</Menu.RadioItem>
				<Menu.RadioItem value="preview">{ getSiteFilterLabel( 'preview' ) }</Menu.RadioItem>
				<Menu.RadioItem value="live">{ getSiteFilterLabel( 'live' ) }</Menu.RadioItem>
			</Menu.RadioGroup>
		</>
	);
}

export function SiteSearchOrFilter( {
	sectionName,
	filter,
	onChange,
	onSearch,
}: SiteFilterProps & { sectionName?: string; onSearch: () => void } ) {
	const resetAfterClose = useRef( false );
	if ( filter === 'all' ) {
		return (
			<SidebarIconButton
				ref={ ( button ) => {
					if ( button && resetAfterClose.current ) {
						resetAfterClose.current = false;
						requestAnimationFrame( () => button.focus() );
					}
				} }
				icon={ <SearchIcon /> }
				label={
					sectionName ? sprintf( __( 'Search sites in %s' ), sectionName ) : __( 'Search sites' )
				}
				className={ styles.groupHoverAction }
				onClick={ onSearch }
			/>
		);
	}

	const label = sectionName
		? sprintf( __( 'Filter sites in %s' ), sectionName )
		: __( 'Filter sites' );
	const value = getSiteFilterLabel( filter );
	return (
		<Menu.Root
			modal={ false }
			onOpenChangeComplete={ ( open ) => {
				if ( ! open && resetAfterClose.current ) onChange( 'all' );
			} }
		>
			<Menu.Trigger
				render={
					<SidebarIconButton
						icon={ <FilterIcon /> }
						label={ label }
						tooltipLabel={ value }
						aria-description={ value }
						className={ styles.activeGroupFilter }
					/>
				}
			/>
			<Menu.Popup aria-label={ label }>
				<SiteFilterItems
					filter={ filter }
					onChange={ ( next ) => {
						if ( next === 'all' ) resetAfterClose.current = true;
						else onChange( next );
					} }
				/>
			</Menu.Popup>
		</Menu.Root>
	);
}

export function SiteFilterMenu( { filter, onChange }: SiteFilterProps ) {
	const label = __( 'Filter by' );
	const value = filter === 'all' ? undefined : getSiteFilterLabel( filter );
	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger aria-description={ value }>
				<FilterIcon />
				{ label }
				{ value && (
					<span className={ styles.filterValue } aria-hidden="true">
						{ value }
					</span>
				) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				<SiteFilterItems filter={ filter } onChange={ onChange } />
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}
