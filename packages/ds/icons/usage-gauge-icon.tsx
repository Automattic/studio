import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function UsageGaugeIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path d="M5 20.5a9.9 9.9 0 1 1 14 0m-7-7 3.5-3.5" />
		</Icon>
	);
}
