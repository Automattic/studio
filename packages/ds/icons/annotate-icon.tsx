import { AnnotationPointer } from './annotation-pointer';
import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function AnnotateIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M13.5 6.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"
			/>
			<AnnotationPointer transform="translate(7.25 7.25) scale(.35)" />
		</StrokeIcon>
	);
}
