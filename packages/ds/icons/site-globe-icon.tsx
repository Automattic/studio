import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function SiteGlobeIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path
				transform="translate(0.75 0.75) scale(0.9375)"
				d="M22 12C22 17.5228 17.5228 22 12 22M22 12C22 6.47715 17.5228 2 12 2M22 12H2M12 22C6.47715 22 2 17.5228 2 12M12 22C9.43223 19.3038 8 15.7233 8 12C8 8.27674 9.43223 4.69615 12 2M12 22C14.5678 19.3038 16 15.7233 16 12C16 8.27674 14.5678 4.69615 12 2M2 12C2 6.47715 6.47715 2 12 2"
			/>
		</Icon>
	);
}
