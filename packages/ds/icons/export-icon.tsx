import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function ExportIcon( {
	arrowDirection = 'down',
	...props
}: ComponentProps< 'svg' > & { arrowDirection?: 'up' | 'down' } ) {
	return (
		<Icon { ...props }>
			<g transform="translate(0.75, 0.75) scale(0.9375)">
				<path
					d="M12 17V3M18 11L12 17L6 11"
					transform={ arrowDirection === 'up' ? 'translate(0 20) scale(1 -1)' : undefined }
				/>
				<path d="M19 21H5" />
			</g>
		</Icon>
	);
}
