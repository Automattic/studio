import type { ComponentProps } from 'react';

const paths = {
	panel: 'M5 2.5h6q3.5 0 3.5 3.5v4q0 3.5-3.5 3.5H5q-3.5 0-3.5-3.5V6Q1.5 2.5 5 2.5Z M5.5 2.5v11',
	back: 'M20 12H4M10 18L4 12L10 6',
	forward: 'M4 12H20M14 18L20 12L14 6',
};

export function WorkspaceNavigationIcon( {
	glyph,
	...props
}: ComponentProps< 'svg' > & { glyph: keyof typeof paths } ) {
	return (
		<svg
			width="16"
			height="16"
			viewBox={ glyph === 'panel' ? '0 0 16 16' : '1 1 22 22' }
			fill="none"
			stroke="currentColor"
			strokeWidth={ glyph === 'panel' ? 1 : 1.25 }
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			{ ...props }
		>
			<path d={ paths[ glyph ] } vectorEffect="non-scaling-stroke" />
		</svg>
	);
}
