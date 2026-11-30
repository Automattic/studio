import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ArrowDownIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M12 4L12 20M6 14L12 20L18 14" />
		</StrokeIcon>
	);
}
