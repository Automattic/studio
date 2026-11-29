import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function KeyboardIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="-3 -3 30 30" { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M8 8H16V16H8V8Z" />
			<path
				vectorEffect="non-scaling-stroke"
				d="M16 16.001L19 16.0005C20.6569 16.0002 22.0002 17.3432 22.0005 19C22.0007 20.6569 20.6578 22.0002 19.0009 22.0005C17.3441 22.0007 16.0007 20.6578 16.0005 19.001L16 16.001Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M8.00145 16.001L5.00145 16.0005C3.34459 16.0002 2.00124 17.3432 2.00098 19C2.00072 20.6569 3.34365 22.0002 5.0005 22.0005C6.65736 22.0007 8.00072 20.6578 8.00098 19.001L8.00145 16.001Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M16 7.99999L19 8.00046C20.6569 8.00072 22.0002 6.65778 22.0005 5.00093C22.0007 3.34408 20.6578 2.00072 19.0009 2.00046C17.3441 2.0002 16.0007 3.34313 16.0005 4.99999L16 7.99999Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M8.00145 7.99999L5.00145 8.00046C3.34459 8.00072 2.00124 6.65778 2.00098 5.00093C2.00072 3.34408 3.34365 2.00072 5.0005 2.00046C6.65736 2.0002 8.00072 3.34313 8.00098 4.99999L8.00145 7.99999Z"
			/>
		</StrokeIcon>
	);
}
