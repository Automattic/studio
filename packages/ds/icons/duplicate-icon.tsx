import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function DuplicateIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<rect x="2.5" y="5.5" width="8" height="8" rx="2" vectorEffect="non-scaling-stroke" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M5.5 5.5v-1a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-1"
			/>
		</StrokeIcon>
	);
}
