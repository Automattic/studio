import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function CheckIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M5 13L9 17L19 7" />
		</StrokeIcon>
	);
}
