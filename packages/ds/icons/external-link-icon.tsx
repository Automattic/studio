import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ExternalLinkIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M6 18L18 6M18 15V6H9" />
		</StrokeIcon>
	);
}
