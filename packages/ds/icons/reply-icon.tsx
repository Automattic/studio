import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ReplyIcon( { size = 16, ...props }: ComponentProps< 'svg' > & { size?: 14 | 16 } ) {
	return (
		<StrokeIcon
			width={ size }
			height={ size }
			viewBox={ `0 0 ${ size } ${ size }` }
			strokeWidth="1.25"
			{ ...props }
		>
			<path
				d={
					size === 14
						? 'M4.75 2.75 1.75 5.75l3 3M1.75 5.75H7A5.25 5.25 0 0 1 12.25 11'
						: 'M5.25 3.25 2.25 6.25l3 3M2.25 6.25h6a6 6 0 0 1 6 6'
				}
			/>
		</StrokeIcon>
	);
}
