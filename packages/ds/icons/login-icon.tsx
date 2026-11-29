import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function LoginIcon( {
	reverse = false,
	...props
}: ComponentProps< 'svg' > & { reverse?: boolean } ) {
	if ( reverse ) return <LogoutIcon { ...props } />;
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M2.00098 11.999L16.001 11.999M12.501 14.999L16.001 11.999L12.501 8.99902"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M9.00195 7C9.01406 4.82497 9.11051 3.64706 9.87889 2.87868C10.7576 2 12.1718 2 15.0002 2L16.0002 2C18.8286 2 20.2429 2 21.1215 2.87868C22.0002 3.75736 22.0002 5.17157 22.0002 8L22.0002 16C22.0002 18.8284 22.0002 20.2426 21.1215 21.1213C20.2429 22 18.8286 22 16.0002 22H15.0002C12.1718 22 10.7576 22 9.87889 21.1213C9.11051 20.3529 9.01406 19.175 9.00195 17"
			/>
		</StrokeIcon>
	);
}

export function LogoutIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M9.00195 7C9.01406 4.82497 9.11051 3.64706 9.87889 2.87868C10.7576 2 12.1718 2 15.0002 2L16.0002 2C18.8286 2 20.2429 2 21.1215 2.87868C22.0002 3.75736 22.0002 5.17157 22.0002 8L22.0002 16C22.0002 18.8284 22.0002 20.2426 21.1215 21.1213C20.2429 22 18.8286 22 16.0002 22H15.0002C12.1718 22 10.7576 22 9.87889 21.1213C9.11051 20.3529 9.01406 19.175 9.00195 17"
			/>
			<path vectorEffect="non-scaling-stroke" d="M15 12L2 12M5.5 15L2 12L5.5 9" />
		</StrokeIcon>
	);
}
