import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function RuneChevronUpIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path transform="translate(0.75 0.75) scale(0.9375)" d="M18 15L12 9L6 15" />
		</Icon>
	);
}
