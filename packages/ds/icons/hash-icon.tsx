import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function HashIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" strokeWidth="1.25" { ...props }>
			<path d="M6.5 2.5l-2 11m7-11l-2 11M3 6h10M2 10h10" />
		</StrokeIcon>
	);
}
