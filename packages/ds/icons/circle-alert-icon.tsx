import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function CircleAlertIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<circle cx="12" cy="12" r="10" vectorEffect="non-scaling-stroke" />
			<path vectorEffect="non-scaling-stroke" d="M12 7V13" />
			<path vectorEffect="non-scaling-stroke" d="M12 16H12.0001" />
		</StrokeIcon>
	);
}
