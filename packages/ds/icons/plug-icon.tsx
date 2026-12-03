import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PlugIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M6.5 7.5h11a2 2 0 0 1 2 2c0 3.3-3.4 6-7.5 6s-7.5-2.7-7.5-6a2 2 0 0 1 2-2Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M9.75 15.25V17c0 .8.55 1.25 1.35 1.25h1.8c.8 0 1.35-.45 1.35-1.25v-1.75"
			/>
			<path vectorEffect="non-scaling-stroke" d="M8.5 2v5.5M15.5 2v5.5M12 18.25V22" />
		</StrokeIcon>
	);
}
