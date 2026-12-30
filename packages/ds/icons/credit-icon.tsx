import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function CreditDiamond( props: ComponentProps< 'path' > ) {
	return (
		<path
			{ ...props }
			d="M19.1 14.82c1.14-1.34 1.71-2 1.71-2.82s-.57-1.48-1.7-2.82l-4.3-5.02C13.5 2.6 12.85 1.84 12 1.84s-1.5.77-2.82 2.31l-4.3 5.03c-1.16 1.34-1.73 2-1.73 2.82s.57 1.48 1.72 2.82l4.3 5.03c1.33 1.54 1.99 2.31 2.83 2.3c.84 0 1.5-.76 2.82-2.3z"
			stroke="currentColor"
			fill="currentColor"
			fillOpacity="0.2"
			strokeWidth="2"
		/>
	);
}

export function CreditIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<CreditDiamond />
		</Icon>
	);
}
