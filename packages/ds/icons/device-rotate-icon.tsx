import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function DeviceRotateIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M16 7.429V4H19.75M16 4C19.125 6.857 21 9 21 12C21 15 19.2476 18.286 16 20"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M10.9289 14.929C12.3096 13.548 13 12.858 13 12C13 11.142 12.3096 10.452 10.9289 9.071C9.5482 7.69 8.8579 7 8 7C7.1421 7 6.4518 7.69 5.0711 9.071C3.6904 10.452 3 11.142 3 12C3 12.858 3.6904 13.548 5.0711 14.929C6.4518 16.31 7.1421 17 8 17C8.8579 17 9.5482 16.31 10.9289 14.929Z"
			/>
		</StrokeIcon>
	);
}
