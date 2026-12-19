import { ArrowUpIcon } from './arrow-up-icon';
import type { ComponentProps } from 'react';

export function ArrowDownIcon( props: ComponentProps< 'svg' > ) {
	return <ArrowUpIcon { ...props } reverse />;
}
