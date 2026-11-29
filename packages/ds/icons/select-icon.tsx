import { AnnotationPointer } from './annotation-pointer';
import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function SelectIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" { ...props }>
			<AnnotationPointer transform="translate(2.5 2.5) scale(.56)" />
		</StrokeIcon>
	);
}
