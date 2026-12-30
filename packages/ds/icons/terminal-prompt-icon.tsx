import { Icon } from './icon';
import type { ComponentProps } from 'react';

export function TerminalPromptIcon( props: ComponentProps< 'svg' > ) {
	return (
		<Icon { ...props }>
			<path transform="translate(0.75 0.75) scale(0.9375)" d="M12 19H20M4 17L10 11L4 5" />
		</Icon>
	);
}
