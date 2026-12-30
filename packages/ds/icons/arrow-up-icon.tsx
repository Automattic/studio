import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function ArrowUpIcon( {
	reverse = false,
	...props
}: ComponentProps< 'svg' > & { reverse?: boolean } ) {
	return (
		<Icon { ...props }>
			<path
				transform={ `translate(0.75 0.75) scale(0.9375) rotate(${ reverse ? 180 : 0 } 12 12)` }
				d="M19 12L12 5L5 12M12 5V19"
			/>
		</Icon>
	);
}
