import type { ComponentProps } from 'react';

const paths = {
	panel:
		'M4.5 2.25H11.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3H4.5a3 3 0 0 1-3-3v-5.5a3 3 0 0 1 3-3ZM5.5 2.25v11.5',
	back: 'M19 12H5.94129M11.8771 5L5.17385 11.5875C4.94205 11.8153 4.94205 12.1847 5.17385 12.4125L11.8771 19',
	up: 'M12 19V5.94129M19 11.8771L12.4125 5.17385C12.1847 4.94205 11.8153 4.94205 11.5875 5.17385L5 11.8771',
	down: 'M12 5V18.05871M5 12.1229L11.5875 18.82615C11.8153 19.05795 12.1847 19.05795 12.4125 18.82615L19 12.1229',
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
