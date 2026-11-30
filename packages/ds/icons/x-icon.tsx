import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function XIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M19.0068 5L5.00684 19" />
			<path vectorEffect="non-scaling-stroke" d="M19 19L5 5" />
		</StrokeIcon>
	);
}
