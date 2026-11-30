import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function SlidersVerticalIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M14 14.5C14 12.8431 15.3431 11.5 17 11.5C18.6568 11.5 20 12.8431 20 14.5C20 16.1569 18.6568 17.5 17 17.5C15.3431 17.5 14 16.1569 14 14.5Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M3.99998 9.5C3.99998 11.1569 5.34312 12.5 6.99998 12.5C8.65683 12.5 9.99998 11.1569 9.99998 9.5C9.99998 7.84315 8.65683 6.5 6.99998 6.5C5.34312 6.5 3.99998 7.84315 3.99998 9.5Z"
			/>
			<path vectorEffect="non-scaling-stroke" d="M16.959 9L16.959 2" />
			<path vectorEffect="non-scaling-stroke" d="M6.95898 15L6.95898 22" />
			<path vectorEffect="non-scaling-stroke" d="M16.959 22L16.959 20" />
			<path vectorEffect="non-scaling-stroke" d="M6.95898 2L6.95898 4" />
		</StrokeIcon>
	);
}
