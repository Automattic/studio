import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ChevronDownIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="-4 -4 32 32" { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M19 9L12 15L5 9" />
		</StrokeIcon>
	);
}
