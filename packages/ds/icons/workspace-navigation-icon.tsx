import type { ComponentProps } from 'react';

const paths = {
	panel:
		'M5.25 2.25h5.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-5.5a3 3 0 0 1-3-3v-5.5a3 3 0 0 1 3-3ZM6.25 2.25v11.5',
	back: 'M19 12H5.94129M11.8771 5L5.17385 11.5875C4.94205 11.8153 4.94205 12.1847 5.17385 12.4125L11.8771 19',
	forward:
		'M5 12H18.0587M12.1229 5L18.8261 11.5875C19.058 11.8153 19.058 12.1847 18.8261 12.4125L12.1229 19',
};

export function WorkspaceNavigationIcon( {
	glyph,
	...props
}: ComponentProps< 'svg' > & { glyph: keyof typeof paths } ) {
	return (
		<svg
			width="16"
			height="16"
			viewBox={ glyph === 'panel' ? '0 0 16 16' : '0 0 24 24' }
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
