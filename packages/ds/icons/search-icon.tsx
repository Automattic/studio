import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function SearchIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path
				transform="translate(0.75 0.75) scale(0.9375)"
				d="M20.9999 21.0002L16.6599 16.6602M19 11C19 15.4183 15.4183 19 11 19C6.58172 19 3 15.4183 3 11C3 6.58172 6.58172 3 11 3C15.4183 3 19 6.58172 19 11Z"
			/>
		</Icon>
	);
}
