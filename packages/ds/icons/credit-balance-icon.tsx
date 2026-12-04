import { Icon } from './icon';
import type { ComponentProps } from 'react';

const radius = 10.75;
const strokeWidth = 1.75;
// Leave a 1.5px opening between the rounded caps on the 24px grid.
const gapPercent = ( ( strokeWidth + 1.5 ) / ( 2 * Math.PI * radius ) ) * 100;

export function CreditBalanceIcon( {
	remainingFraction,
	...props
}: ComponentProps< 'svg' > & { remainingFraction: number } ) {
	const percent = Math.min( 1, Math.max( 0, remainingFraction ) ) * 100;
	const trackPercent = percent === 0 ? 100 : 100 - percent - 2 * gapPercent;

	return (
		<Icon strokeWidth={ strokeWidth } { ...props }>
			{ trackPercent > 0 && (
				<circle
					cx="12"
					cy="12"
					r={ radius }
					pathLength="100"
					stroke="var(--muted-foreground, currentColor)"
					strokeDasharray={ `${ trackPercent } 100` }
					transform={ `rotate(${ -90 + ( percent + gapPercent ) * 3.6 } 12 12)` }
				/>
			) }
			{ percent > 0 && (
				<circle
					cx="12"
					cy="12"
					r={ radius }
					pathLength="100"
					stroke="var(--accent, currentColor)"
					strokeDasharray={ `${ percent } 100` }
					transform="rotate(-90 12 12)"
				/>
			) }
			<path
				d="M19.1 14.82c1.14-1.34 1.71-2 1.71-2.82s-.57-1.48-1.7-2.82l-4.3-5.02C13.5 2.6 12.85 1.84 12 1.84s-1.5.77-2.82 2.31l-4.3 5.03c-1.16 1.34-1.73 2-1.73 2.82s.57 1.48 1.72 2.82l4.3 5.03c1.33 1.54 1.99 2.31 2.83 2.3c.84 0 1.5-.76 2.82-2.3z"
				transform="translate(6 6) scale(.5)"
				color="var(--accent, currentColor)"
				stroke="currentColor"
				fill="currentColor"
				fillOpacity="0.2"
				strokeWidth="2"
			/>
		</Icon>
	);
}
