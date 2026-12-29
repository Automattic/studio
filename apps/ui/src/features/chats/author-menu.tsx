import { Button, Menu } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { createContext, useContext, type ReactNode } from 'react';
import { clsx } from 'clsx';
import styles from './author-menu.module.css';

type Author = { type: 'bot' | 'person'; id?: string; name: string };

type AuthorActions = {
	mention?: () => void;
	showMember?: () => void;
	edit?: () => void;
	showBots?: () => void;
};

export type GetAuthorActions = ( author: Author & { id: string } ) => AuthorActions;

/** What can be done with someone in this chat, or nothing. */
export const AuthorActionsContext = createContext< GetAuthorActions | undefined >( undefined );

/** The name above a message, which opens what can be done with its author. */
export function AuthorMenu( {
	author: { type, id, name },
	className,
	children,
}: {
	author: Author;
	className?: string;
	children: ReactNode;
} ) {
	const getActions = useContext( AuthorActionsContext );
	const { mention, showMember, edit, showBots } =
		( id && getActions?.( { type, id, name } ) ) || {};
	if ( ! mention && ! showMember && ! edit && ! showBots ) {
		return <div className={ className }>{ children }</div>;
	}
	return (
		<Menu.Root modal={ false }>
			<Menu.Trigger
				render={ <Button variant="unstyled" className={ clsx( className, styles.trigger ) } /> }
			>
				{ children }
			</Menu.Trigger>
			<Menu.Popup side="bottom" align="start">
				{ mention && <Menu.Item onClick={ mention }>{ __( 'Mention' ) }</Menu.Item> }
				{ showMember && (
					<Menu.Item onClick={ showMember }>
						{ type === 'bot' ? __( 'When it answers' ) : __( 'Show in members' ) }
					</Menu.Item>
				) }
				{ edit && <Menu.Item onClick={ edit }>{ __( 'Edit bot' ) }</Menu.Item> }
				{ showBots && (
					<>
						<Menu.Separator />
						<Menu.Item onClick={ showBots }>{ __( 'All bots and automations' ) }</Menu.Item>
					</>
				) }
			</Menu.Popup>
		</Menu.Root>
	);
}
