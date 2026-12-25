import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PlayIcon( {
	filled = false,
	...props
}: ComponentProps< 'svg' > & { filled?: boolean } ) {
	return (
		<StrokeIcon
			width="16"
			height="16"
			viewBox="0 0 16 16"
			strokeWidth="1.25"
			fill={ filled ? 'currentColor' : 'none' }
			{ ...props }
		>
			<path d="M4.25 4C4.25 3.05 5.3 2.5 6.1 3L12.35 7C13.1 7.48 13.1 8.52 12.35 9L6.1 13C5.3 13.5 4.25 12.95 4.25 12Z" />
		</StrokeIcon>
	);
}
