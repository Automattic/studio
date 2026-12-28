import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	IconButton,
	Menu,
} from '@studio/ds';
import { ChatIcon, EllipsisVerticalIcon, TrashIcon } from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { errorMessage, knownErrorDescription } from '@/data/app-messages';
import { useAutomations, useChangeAutomation } from '@/data/queries/use-organization-bots';
import { useSessions } from '@/data/queries/use-sessions';
import { RelativeTime } from '@/features/site-card';
import { getSessionTitle } from '@/lib/chat-mention';
import { BotAvatar } from './bot-avatar';
import { SettingsGroup, SettingsRow, SettingsToggle } from './rows';
import styles from './style.module.css';
import type { Automation, OrganizationBot } from '@/data/core';

function DeleteAutomationDialog( {
	automation,
	onDelete,
	onClose,
}: {
	automation: Automation;
	onDelete: () => void;
	onClose: () => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: an automation's name. */
							__( 'Delete %s?' ),
							automation.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'It won’t run again. Its replies stay in the chat. You can’t undo this.' ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button ref={ cancel } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						onClick={ () => {
							onDelete();
							onClose();
						} }
					>
						{ __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

/** What the bots do on a schedule. They're added by asking a bot in a chat. */
export function AutomationsGroup( { bots }: { bots: OrganizationBot[] } ) {
	const { data: automations } = useAutomations();
	const { data: sessions } = useSessions();
	const change = useChangeAutomation();
	const navigate = useNavigate();
	const [ deleting, setDeleting ] = useState< Automation | null >( null );
	if ( ! automations?.length ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'Automations' ) }
			description={ __(
				'What your bots do on a schedule while WordPress Studio is open. Ask a bot in a chat to add or change one.'
			) }
		>
			{ automations.map( ( automation ) => {
				const { id, name, when, reads, last, paused } = automation;
				const bot = bots.find( ( candidate ) => candidate.id === automation.bot );
				const chat = sessions?.find( ( session ) => session.id === automation.chat );
				const changed = change.variables?.id === id ? change.variables : undefined;
				// Shows the choice while the bots' WordPress saves it.
				const isOn =
					change.isPending && changed && changed.action !== 'delete'
						? changed.action === 'resume'
						: ! paused;
				return (
					<SettingsRow
						key={ id }
						title={ name }
						showCopyLink={ false }
						icon={ bot && <BotAvatar name={ bot.name } icon={ bot.icon } /> }
						error={
							changed && change.error
								? knownErrorDescription( change.error ) ?? errorMessage( change.error )
								: undefined
						}
						description={
							<>
								<span className={ styles.botJob }>
									{ bot
										? sprintf(
												/* translators: 1: a bot's name. 2: a schedule, like "Every Monday at 9:00". */
												__( '%1$s · %2$s' ),
												bot.name,
												when
										  )
										: when }
								</span>
								{ reads && (
									<span className={ styles.botJob }>
										{ sprintf(
											/* translators: %s: a web address. */
											__( 'Reads what’s new at %s' ),
											reads
										) }
									</span>
								) }
								{ chat && (
									<span className={ styles.botJob }>
										{ sprintf(
											/* translators: %s: a chat's title. */
											__( 'Replies in “%s”' ),
											getSessionTitle( chat )
										) }
									</span>
								) }
								<span className={ styles.botJob }>
									{ last ? (
										<RelativeTime
											timestamp={ last * 1000 }
											active
											formatLabel={ ( time ) =>
												sprintf(
													/* translators: %s: how long ago, like "2 hours ago". */
													__( 'Last run: %s' ),
													time
												)
											}
										/>
									) : (
										__( 'Hasn’t run yet' )
									) }
								</span>
							</>
						}
					>
						<SettingsToggle
							label={ sprintf(
								/* translators: %s: an automation's name. */
								__( 'Run %s' ),
								name
							) }
							checked={ isOn }
							disabled={ change.isPending }
							onChange={ ( on ) => change.mutate( { id, action: on ? 'resume' : 'pause' } ) }
						/>
						<Menu.Root>
							<Menu.Trigger
								render={
									<IconButton
										disabled={ change.isPending }
										icon={ <EllipsisVerticalIcon /> }
										label={ sprintf(
											/* translators: %s: an automation's name. */
											__( 'Actions for %s' ),
											name
										) }
									/>
								}
							/>
							<Menu.Popup side="bottom" align="end">
								{ chat && (
									<>
										<Menu.Item
											onClick={ () =>
												void navigate( {
													to: '/sessions/$sessionId',
													params: { sessionId: chat.id },
												} )
											}
										>
											<ChatIcon />
											{ __( 'Open chat' ) }
										</Menu.Item>
										<Menu.Separator />
									</>
								) }
								<Menu.Item destructive onClick={ () => setDeleting( automation ) }>
									<TrashIcon />
									{ __( 'Delete' ) }
								</Menu.Item>
							</Menu.Popup>
						</Menu.Root>
					</SettingsRow>
				);
			} ) }
			{ deleting && (
				<DeleteAutomationDialog
					automation={ deleting }
					onDelete={ () => change.mutate( { id: deleting.id, action: 'delete' } ) }
					onClose={ () => setDeleting( null ) }
				/>
			) }
		</SettingsGroup>
	);
}
