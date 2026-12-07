import { useId } from 'react';
import { CreditDiamond } from './credit-icon';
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
			<CreditDiamond transform="translate(6 6) scale(.5)" />
		</Icon>
	);
}
