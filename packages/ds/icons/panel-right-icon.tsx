import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function PanelRightIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon viewBox="0 0 16 16" strokeWidth="1.25" { ...props }>
			<rect x="1.5" y="2.25" width="13" height="11.5" rx="3" />
			<path d="M8 2.25v11.5" />
		</StrokeIcon>
	);
}
