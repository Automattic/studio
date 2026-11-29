import type { ComponentProps } from 'react';

const paths = {
	panel:
		'M14 21H10C6.22876 21 4.34315 21 3.17157 19.8284C2 18.6569 2 16.7712 2 13V11C2 7.22876 2 5.34315 3.17157 4.17157C4.34315 3 6.22876 3 10 3H14C17.7712 3 19.6569 3 20.8284 4.17157C22 5.34315 22 7.22876 22 11V13C22 16.7712 22 18.6569 20.8284 19.8284C19.6569 21 17.7712 21 14 21Z M9 21L9 3',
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
			viewBox={ glyph === 'panel' ? '0 0 24 24' : '1 1 22 22' }
			fill="none"
			stroke="currentColor"
			strokeWidth="1.25"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			{ ...props }
		>
			<path d={ paths[ glyph ] } vectorEffect="non-scaling-stroke" />
		</svg>
	);
}
