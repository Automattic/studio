import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function BranchIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M5 5.5v5M5 10a2 2 0 0 1 2-2h3.5a2 2 0 0 0 2-2v-.5"
			/>
			<circle cx="5" cy="4" r="1.5" vectorEffect="non-scaling-stroke" />
			<circle cx="5" cy="12" r="1.5" vectorEffect="non-scaling-stroke" />
			<circle cx="12.5" cy="4" r="1.5" vectorEffect="non-scaling-stroke" />
		</StrokeIcon>
	);
}
