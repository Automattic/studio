import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function MinusIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M20 12L4 12" />
		</StrokeIcon>
	);
}
