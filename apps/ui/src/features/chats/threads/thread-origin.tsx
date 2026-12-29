import { MemberName } from '../member-name';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export function ThreadOrigin( {
	author,
	text,
	children,
}: {
	author: ComponentProps< typeof MemberName >[ 'member' ];
	text: string;
	children?: ReactNode;
} ) {
	return (
		<div className={ styles.threadOrigin }>
			<span className={ styles.originAuthor }>
				<MemberName member={ author } />
			</span>
			<div className={ styles.originText }>{ text }</div>
			{ children }
		</div>
	);
}
