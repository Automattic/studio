import { Icon } from './icon';
import type { ComponentProps } from 'react';

const BARS = [
	{ x: 8.5, height: 7 },
	{ x: 12, height: 11 },
	{ x: 15.5, height: 7 },
];
const CENTER = 8.5;

/** Lucide's microphone with bars for its capsule, each as tall as its level, from 0 to 1. */
export function MicLevelIcon( {
	levels,
	...props
}: ComponentProps< 'svg' > & { levels: readonly [ number, number, number ] } ) {
	return (
		<Icon { ...props }>
			<path d="M12 19v3" />
			<path d="M19 10v2a7 7 0 0 1-14 0v-2" />
			{ BARS.map( ( { x, height }, index ) => {
				const length = levels[ index ] * height;
				return <path key={ x } d={ `M${ x } ${ CENTER - length / 2 }v${ length }` } />;
			} ) }
		</Icon>
	);
}
