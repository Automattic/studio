import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function SmartphoneIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<rect x="4" y="2" width="16" height="20" rx="2" />
			<path d="M12 18h.01" />
		</Icon>
	);
}
