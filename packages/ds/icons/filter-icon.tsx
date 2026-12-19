import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function FilterIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon strokeWidth={ 2 } { ...props }>
			<path d="M2 5H22M6 12H18M9 19H15" transform="translate(0.75 0.75) scale(0.9375)" />
		</StrokeIcon>
	);
}
