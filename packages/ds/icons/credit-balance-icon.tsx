import { useId } from 'react';
import { Icon } from './icon';
import type { ComponentProps } from 'react';

const radius = 10.75;
const strokeWidth = 1.75;
export function CreditBalanceIcon( {
	remainingFraction,
	...props
}: ComponentProps< 'svg' > & { remainingFraction: number } ) {
	const percent = Math.min( 1, Math.max( 0, remainingFraction ) ) * 100;
	const maskId = useId();
	const arc = {
		cx: 12,
		cy: 12,
		r: radius,
		pathLength: 100,
		strokeDasharray: `${ percent } 100`,
		transform: 'rotate(-90 12 12)',
	};

	return (
		<Icon strokeWidth={ strokeWidth } { ...props }>
			{ percent < 100 && (
				<>
					{ percent > 0 && (
						<mask id={ maskId } maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
							<rect width="24" height="24" fill="white" stroke="none" />
							<circle { ...arc } stroke="black" strokeWidth={ strokeWidth + 4 } />
						</mask>
					) }
					<circle
						cx="12"
						cy="12"
						r={ radius }
						stroke="var(--control-track-background, currentColor)"
						mask={ percent > 0 ? `url(#${ maskId })` : undefined }
					/>
				</>
			) }
			{ percent > 0 && <circle { ...arc } stroke="currentColor" /> }
			<path
				d="M19.1 14.82c1.14-1.34 1.71-2 1.71-2.82s-.57-1.48-1.7-2.82l-4.3-5.02C13.5 2.6 12.85 1.84 12 1.84s-1.5.77-2.82 2.31l-4.3 5.03c-1.16 1.34-1.73 2-1.73 2.82s.57 1.48 1.72 2.82l4.3 5.03c1.33 1.54 1.99 2.31 2.83 2.3c.84 0 1.5-.76 2.82-2.3z"
				transform="translate(6 6) scale(.5)"
				stroke="currentColor"
				fill="currentColor"
				fillOpacity="0.2"
				strokeWidth="2"
			/>
		</Icon>
	);
}
