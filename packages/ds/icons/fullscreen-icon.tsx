import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function FullscreenIcon( {
	inward = false,
	...props
}: ComponentProps< 'svg' > & { inward?: boolean } ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path
				d={ inward ? 'M9 2.5v4.5h4.5M2.5 9h4.5v4.5' : 'M8 3.5h4.5V8M3.5 8v4.5H8' }
				vectorEffect="non-scaling-stroke"
			/>
		</StrokeIcon>
	);
}
