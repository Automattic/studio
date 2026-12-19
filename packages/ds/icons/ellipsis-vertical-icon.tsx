import type { ComponentProps } from 'react';

export function EllipsisVerticalIcon( props: ComponentProps< 'svg' > ) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="currentColor"
			aria-hidden="true"
			{ ...props }
		>
			<circle cx="12" cy="12" r="2" />
			<circle cx="12" cy="5" r="2" />
			<circle cx="12" cy="19" r="2" />
		</svg>
	);
}
