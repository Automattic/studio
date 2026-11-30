import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PlayIcon( {
	filled = false,
	size = 16,
	...props
}: ComponentProps< 'svg' > & { filled?: boolean; size?: 14 | 16 } ) {
	if ( ! filled ) {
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
							? 'M3.25 3C3.25 2.1 4.2 1.65 5 2.15L11 6C11.75 6.45 11.75 7.55 11 8L5 11.85C4.2 12.35 3.25 11.9 3.25 11Z'
							: 'M4.25 4C4.25 3.05 5.3 2.5 6.1 3L12.35 7C13.1 7.48 13.1 8.52 12.35 9L6.1 13C5.3 13.5 4.25 12.95 4.25 12Z'
					}
				/>
			</StrokeIcon>
		);
	}
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			xmlns="http://www.w3.org/2000/svg"
			aria-hidden="true"
			{ ...props }
		>
			<path
				d="M17.7721 9.48786L9.88534 4.33957C7.8899 3.03699 5.24547 4.46875 5.24547 6.8517V17.1483C5.24547 19.5313 7.8899 20.963 9.88534 19.6604L17.7721 14.5121C19.5856 13.3283 19.5856 10.6717 17.7721 9.48786Z"
				fill="currentColor"
				stroke="none"
			/>
		</svg>
	);
}
