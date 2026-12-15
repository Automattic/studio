import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function ProvidersIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M12 22C7.28595 22 4.92893 22 3.46447 20.5355C2 19.0711 2 16.714 2 12C2 7.28595 2 4.92893 3.46447 3.46447C4.92893 2 7.28595 2 12 2C16.714 2 19.0711 2 20.5355 3.46447C22 4.92893 22 7.28595 22 12C22 16.714 22 19.0711 20.5355 20.5355C19.0711 22 16.714 22 12 22Z"
			/>
			<path vectorEffect="non-scaling-stroke" d="M15 12L12 12M12 12L9 12M12 12L12 9M12 12L12 15" />
		</StrokeIcon>
	);
}
