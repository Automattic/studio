import { ActionList } from '@studio/ds';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

export function DestinationRow( {
	trailing = null,
	...props
}: ComponentProps< typeof ActionList.Item > ) {
	return (
		<ActionList.Item
			className={ styles.destinationRowControl }
			compact
			trailing={ trailing }
			{ ...props }
		/>
	);
}
