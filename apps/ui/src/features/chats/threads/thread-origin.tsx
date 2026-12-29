import { MemberName } from '../member-name';
import { AssistantText, UserTurn } from '../session-view/conversation/message';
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
			{ author.type === 'person' ? (
				<UserTurn showActions authorName={ author.name } peer text={ text } />
			) : (
				<AssistantText
					authorName={ author.name }
					text={ text }
					messageText={ text }
					copyText={ text }
				/>
			) }
			{ children }
		</div>
	);
}
