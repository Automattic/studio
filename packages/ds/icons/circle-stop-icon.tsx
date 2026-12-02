import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function CircleStopIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="-1 -1 26 26" { ...props }>
			<circle cx="12" cy="12" r="10" vectorEffect="non-scaling-stroke" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M12 16C10.1144 16 9.17157 16 8.58579 15.4142C8 14.8284 8 13.8856 8 12C8 10.1144 8 9.17157 8.58579 8.58579C9.17157 8 10.1144 8 12 8C13.8856 8 14.8284 8 15.4142 8.58579C16 9.17157 16 10.1144 16 12C16 13.8856 16 14.8284 15.4142 15.4142C14.8284 16 13.8856 16 12 16Z"
			/>
		</StrokeIcon>
	);
}
