import { Menu } from '@studio/ds';
import { FilterIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import type { SiteFilter } from '@/data/use-sidebar-view';
import styles from './style.module.css';

export function getSiteFilterLabel( filter: SiteFilter ) {
	switch ( filter ) {
		case 'local':
			return __( 'Local' );
		case 'live':
			return __( 'Live' );
		case 'all':
			return __( 'All sites' );
	}
}

export function SiteFilterMenu( {
	filter,
	onChange,
}: {
	filter: SiteFilter;
	onChange: ( filter: SiteFilter ) => void;
} ) {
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
				<Menu.RadioGroup aria-label={ label } value={ filter } onValueChange={ onChange }>
					<Menu.RadioItem value="all">{ getSiteFilterLabel( 'all' ) }</Menu.RadioItem>
					<Menu.RadioItem value="local">{ getSiteFilterLabel( 'local' ) }</Menu.RadioItem>
					<Menu.RadioItem value="live">{ getSiteFilterLabel( 'live' ) }</Menu.RadioItem>
				</Menu.RadioGroup>
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}
