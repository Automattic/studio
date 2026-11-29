import { StrokeIcon } from '@studio/ds/icons';
import type { ComponentProps } from 'react';

export function ChangesIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<circle cx="12" cy="12" r="10" vectorEffect="non-scaling-stroke" />
			<path vectorEffect="non-scaling-stroke" d="M12 8V12L14.5 14.5" />
		</StrokeIcon>
	);
}
