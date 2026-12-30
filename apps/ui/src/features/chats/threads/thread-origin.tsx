import { AuthorMenu } from '../author-menu';
import { MemberName } from '../member-name';
import { AssistantText, UserTurn } from '../session-view/conversation/message';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export function ThreadOrigin( {
	author,
	text,
	above,
	children,
}: {
	author: ComponentProps< typeof MemberName >[ 'member' ] & { id?: string };
	text: string;
	above?: ReactNode;
	children?: ReactNode;
} ) {
	return (
		<div className={ styles.threadOrigin }>
			<AuthorMenu author={ author } className={ styles.originAuthor }>
				<MemberName member={ author } />
			</AuthorMenu>
			{ above }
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
