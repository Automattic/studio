import { StrokeIcon } from './stroke-icon';
import type { ComponentProps } from 'react';

export function BugIcon( props: ComponentProps< 'svg' > ) {
	return (
		<StrokeIcon { ...props }>
			<path
				vectorEffect="non-scaling-stroke"
				d="M19 11.9375V15C19 18.866 15.866 22 12 22C8.13401 22 5 18.866 5 15V11.9375C5 9.76288 6.76288 8 8.9375 8H15.0625C17.2371 8 19 9.76288 19 11.9375Z"
			/>
			<path
				vectorEffect="non-scaling-stroke"
				d="M16.5 8.27065V7.5C16.5 5.01472 14.4853 3 12 3C9.51472 3 7.5 5.01472 7.5 7.5V8.27065"
			/>
			<path vectorEffect="non-scaling-stroke" d="M19 14H22" />
			<path vectorEffect="non-scaling-stroke" d="M5 14H2" />
			<path vectorEffect="non-scaling-stroke" d="M14.29 3.62571L16.9996 2" />
			<path vectorEffect="non-scaling-stroke" d="M9.70996 3.62569L7.00047 2" />
			<path vectorEffect="non-scaling-stroke" d="M17.7998 18.9202L20.4997 20.0002" />
			<path vectorEffect="non-scaling-stroke" d="M17.7803 9.08786L20.5004 7.99981" />
			<path vectorEffect="non-scaling-stroke" d="M6.2002 18.9203L3.50036 20.0002" />
			<path vectorEffect="non-scaling-stroke" d="M6.2207 9.08781L3.50067 7.9998" />
		</StrokeIcon>
	);
}
