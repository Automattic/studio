import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function DatabaseIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M4 18V6" />
			<path vectorEffect="non-scaling-stroke" d="M20 6V18" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M4 6C4 8.20914 7.58172 10 12 10C16.4183 10 20 8.20914 20 6C20 3.79086 16.4183 2 12 2C7.58172 2 4 3.79086 4 6Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M20 12C20 14.2091 16.4183 16 12 16C7.58172 16 4 14.2091 4 12"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M20 18C20 20.2091 16.4183 22 12 22C7.58172 22 4 20.2091 4 18"
			/>
		</StrokeIcon>
	);
}
