import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ArrowUpIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M12 20L12 4M6 10L12 4L18 10" />
		</StrokeIcon>
	);
}
