import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function RotateCwIcon( {
	counterclockwise = false,
	...props
}: ComponentProps< 'svg' > & { counterclockwise?: boolean } ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				transform={ counterclockwise ? 'translate(24 0) scale(-1 1)' : undefined }
				d="M18.364 8.05026L17.6569 7.34315C14.5327 4.21896 9.46734 4.21896 6.34315 7.34315C3.21895 10.4673 3.21895 15.5327 6.34315 18.6569C9.46734 21.7811 14.5327 21.7811 17.6569 18.6569C19.4737 16.84 20.234 14.3668 19.9377 12.0005M18.364 3.80762V8.05026H14.1213"
			/>
		</StrokeIcon>
	);
}
