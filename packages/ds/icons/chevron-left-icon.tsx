import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ChevronLeftIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="-4 -4 32 32" { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M15 5L9 12L15 19" />
		</StrokeIcon>
	);
}
