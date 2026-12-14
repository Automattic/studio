import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function ArrowUpIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path transform="translate(0.75 0.75) scale(0.9375)" d="M19 12L12 5L5 12M12 5V19" />
		</Icon>
	);
}
