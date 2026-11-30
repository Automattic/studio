import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function GlobeIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" strokeWidth="1.25" { ...props }>
			<circle cx="8" cy="8" r="6.25" />
			<path d="M1.75 8.25h12.5M8 1.75C9.75 3.5 10.5 5.75 10.5 8C10.5 10.25 9.75 12.5 8 14.25C6.25 12.5 5.5 10.25 5.5 8C5.5 5.75 6.25 3.5 8 1.75Z" />
		</StrokeIcon>
	);
}
