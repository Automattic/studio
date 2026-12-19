import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function UserIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<circle cx="12" cy="6" r="4" vectorEffect="non-scaling-stroke" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M20 17.5C20 19.9853 20 22 12 22C4 22 4 19.9853 4 17.5C4 15.0147 7.58172 13 12 13C16.4183 13 20 15.0147 20 17.5Z"
			/>
		</StrokeIcon>
	);
}
