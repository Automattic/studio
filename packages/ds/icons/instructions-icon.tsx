import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function InstructionsIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M11 22H13C16.7712 22 18.6569 22 19.8284 20.8284C21 19.6569 21 17.7712 21 14V10C21 6.22876 21 4.34315 19.8284 3.17157C18.6569 2 16.7712 2 13 2H11C7.22876 2 5.34315 2 4.17157 3.17157C3 4.34315 3 6.22876 3 10V14C3 17.7712 3 19.6569 4.17157 20.8284C5.34315 22 7.22876 22 11 22Z"
			/>
			<path vectorEffect="non-scaling-stroke" d="M8 10H16" />
			<path vectorEffect="non-scaling-stroke" d="M8 14H13" />
		</StrokeIcon>
	);
}
