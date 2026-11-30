import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ExportIcon( {
	arrowDirection = 'down',
	...props
}: ComponentProps< 'svg' > & { arrowDirection?: 'up' | 'down' } ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M3 15C3 17.8284 3 19.2426 3.87868 20.1213C4.75736 21 6.17157 21 9 21H15C17.8284 21 19.2426 21 20.1213 20.1213C21 19.2426 21 17.8284 21 15"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				transform={ arrowDirection === 'up' ? 'translate(0 19) scale(1 -1)' : undefined }
				d="M12 3V16M8 11.625L12 16L16 11.625"
			/>
		</StrokeIcon>
	);
}
