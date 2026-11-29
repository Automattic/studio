import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function CodeIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M17 7.82959L18.6965 9.35641C20.239 10.7447 21.0103 11.4389 21.0103 12.3296C21.0103 13.2203 20.239 13.9145 18.6965 15.3028L17 16.8296"
			/>
			<path vectorEffect="non-scaling-stroke" d="M13.9863 5L11.9995 12.4149L10.0127 19.8297" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M6.99956 7.82959L5.30309 9.35641C3.76054 10.7447 2.98926 11.4389 2.98926 12.3296C2.98926 13.2203 3.76054 13.9145 5.30309 15.3028L6.99956 16.8296"
			/>
		</StrokeIcon>
	);
}
