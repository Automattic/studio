import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function FullscreenIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path d="M8 3.5h4.5V8M3.5 8v4.5H8" vectorEffect="non-scaling-stroke" />
		</StrokeIcon>
	);
}
