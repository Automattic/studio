import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function DuplicateIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M5.5 10.5H4A2.5 2.5 0 0 1 1.5 8V4A2.5 2.5 0 0 1 4 1.5h4a2.5 2.5 0 0 1 2.5 2.5v1.5"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M8 5.5h4a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5V8A2.5 2.5 0 0 1 8 5.5Z"
			/>
		</StrokeIcon>
	);
}
