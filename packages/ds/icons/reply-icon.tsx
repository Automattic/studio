import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ReplyIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon width="16" height="16" viewBox="0 0 16 16" strokeWidth="1.25" { ...props }>
			<path d="M5.25 3.25 2.25 6.25l3 3M2.25 6.25h6a6 6 0 0 1 6 6" />
		</StrokeIcon>
	);
}
