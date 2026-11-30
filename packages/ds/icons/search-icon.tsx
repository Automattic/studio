import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function SearchIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M21 11.5a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM18.2168 18.2178l3.7826 3.7826"
			/>
		</StrokeIcon>
	);
}
