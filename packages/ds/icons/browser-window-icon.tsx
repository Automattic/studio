import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function BrowserWindowIcon( {
	topBarFilled = false,
	...props
}: ComponentProps< 'svg' > & { topBarFilled?: boolean } ) {
	return (
		<Icon { ...props }>
			{ topBarFilled ? (
				<path d="M3 9V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4Z" fill="currentColor" stroke="none" />
			) : null }
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<path d="M3 9h18" />
		</Icon>
	);
}
