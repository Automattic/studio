import { RotateCwIcon } from './rotate-cw-icon';
import type { ComponentProps } from 'react';

export function RotateCcwIcon( props: ComponentProps< 'svg' > ) {
	return <RotateCwIcon { ...props } counterclockwise />;
}
