import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function RuneChevronDownIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path transform="translate(0.75 0.75) scale(0.9375)" d="M6 9L12 15L18 9" />
		</Icon>
	);
}
