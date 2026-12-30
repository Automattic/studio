import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PlayIcon( {
	filled = false,
	size = 16,
	...props
}: ComponentProps< 'svg' > & { filled?: boolean; size?: 14 | 16 } ) {
	return (
		<StrokeIcon
			width={ size }
			height={ size }
			viewBox={ `0 0 ${ size } ${ size }` }
			strokeWidth="1.25"
			fill={ filled ? 'currentColor' : 'none' }
			{ ...props }
		>
			<path
				d={
					size === 14
						? 'M3.25 3C3.25 2.1 4.2 1.65 5 2.15L11 6C11.75 6.45 11.75 7.55 11 8L5 11.85C4.2 12.35 3.25 11.9 3.25 11Z'
						: 'M4.25 4C4.25 3.05 5.3 2.5 6.1 3L12.35 7C13.1 7.48 13.1 8.52 12.35 9L6.1 13C5.3 13.5 4.25 12.95 4.25 12Z'
				}
			/>
		</StrokeIcon>
	);
}
