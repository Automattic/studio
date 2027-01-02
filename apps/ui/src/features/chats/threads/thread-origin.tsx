import { AuthorMenu } from '../author-menu';
import { MemberName } from '../member-name';
import { AssistantText, MessageAttachments, UserTurn } from '../session-view/conversation/message';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export function ThreadOrigin( {
	author,
	own,
	text,
	files,
	above,
}: {
	author: ComponentProps< typeof MemberName >[ 'member' ] & { id?: string };
	own?: boolean;
	text: string;
	files?: ComponentProps< typeof MessageAttachments >[ 'files' ];
	above?: ReactNode;
} ) {
	const ownMessage = author.type === 'person' && own;
	return (
		<div className={ styles.threadOrigin }>
			{ ! ownMessage && (
				<AuthorMenu author={ author } className={ styles.originAuthor }>
					<MemberName member={ author } />
				</AuthorMenu>
			) }
			{ above }
			{ author.type === 'person' ? (
				<UserTurn
					showActions
					authorName={ author.name }
					peer={ ! ownMessage }
					files={ ownMessage ? files : undefined }
					text={ text }
				/>
			) : (
				<AssistantText
					authorName={ author.name }
					text={ text }
					messageText={ text }
					copyText={ text }
				/>
			) }
			{ ! ownMessage && <MessageAttachments files={ files } /> }
		</div>
	);
}
