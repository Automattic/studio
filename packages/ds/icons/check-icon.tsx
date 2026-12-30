import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function CheckIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path transform="translate(0.75 0.75) scale(0.9375)" d="M20 6L9 17L4 12" />
		</Icon>
	);
}
