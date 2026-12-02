import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function LockIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<g transform="translate(1.8 0) scale(.85 1)">
				<path
					vectorEffect="non-scaling-stroke"
					d="M8 22H16C18.8284 22 20.2426 22 21.1213 21.1213C22 20.2426 22 18.8284 22 16C22 13.1716 22 11.7574 21.1213 10.8787C20.2426 10 18.8284 10 16 10H8C5.17157 10 3.75736 10 2.87868 10.8787C2 11.7574 2 13.1716 2 16C2 18.8284 2 20.2426 2.87868 21.1213C3.75736 22 5.17157 22 8 22Z"
				/>
				<path
					vectorEffect="non-scaling-stroke"
					d="M6 10V8C6 4.68629 8.68629 2 12 2C15.3137 2 18 4.68629 18 8V10"
				/>
			</g>
		</StrokeIcon>
	);
}
