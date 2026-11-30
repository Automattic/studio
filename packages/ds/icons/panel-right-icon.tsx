import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PanelRightIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M12 21L12 3" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M10 21H14C17.7712 21 19.6569 21 20.8284 19.8284C22 18.6569 22 16.7712 22 13V11C22 7.22876 22 5.34315 20.8284 4.17157C19.6569 3 17.7712 3 14 3H10C6.22876 3 4.34315 3 3.17157 4.17157C2 5.34315 2 7.22876 2 11V13C2 16.7712 2 18.6569 3.17157 19.8284C4.34315 21 6.22876 21 10 21Z"
			/>
		</StrokeIcon>
	);
}
