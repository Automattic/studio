import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function AnnotateIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M13.5 6.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"
			/>
			<g transform="translate(7.25 7.25) scale(.35)">
				<path
					vectorEffect="non-scaling-stroke"
					d="M10.5275 2.99281L3.16496 19.5025C2.49789 20.9984 3.97914 22.5499 5.36689 21.809L11.2706 18.657C11.7298 18.4118 12.2702 18.4118 12.7294 18.657L18.6331 21.809C20.0209 22.5499 21.5021 20.9984 20.835 19.5025L13.4725 2.99281C12.8822 1.66906 11.1178 1.66906 10.5275 2.99281Z"
					transform="rotate(-45) translate(-12 -2)"
				/>
			</g>
		</StrokeIcon>
	);
}
