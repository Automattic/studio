import {
	AlertDialog,
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldDescription,
	FieldLabel,
	IconButton,
	Input,
	Menu,
	Textarea,
} from '@studio/ds';
import { ChatIcon, EllipsisVerticalIcon, PencilIcon, TrashIcon } from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { errorMessage, knownErrorDescription } from '@/data/app-messages';
import { useLiveBotSites } from '@/data/queries/use-live-sites';
import {
	useAutomations,
	useChangeAutomation,
	useOrganizationBots,
} from '@/data/queries/use-organization-bots';
import { useSessions } from '@/data/queries/use-sessions';
import {
	useChangeSiteAutomation,
	useEditSiteAutomation,
	useSiteAutomations,
} from '@/data/queries/use-site-automations';
import { useConversationAgents } from '@/data/queries/use-site-conversations';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { RelativeTime } from '@/features/site-card';
import { getSessionTitle } from '@/lib/chat-mention';
import { describeSchedule } from './automation-schedule';
import { BotAvatar } from './bot-avatar';
import { SettingsGroup, SettingsRow, SettingsToggle } from './rows';
import styles from './style.module.css';
import type { Automation, SiteDetails } from '@/data/core';
import type { SiteAutomation } from '@studio/providers';
import type { ReactNode } from 'react';

function DeleteAutomationDialog( {
	name,
	onDelete,
	onClose,
}: {
	name: string;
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
							name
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

const Line = ( { children }: { children: ReactNode } ) => (
	<span className={ styles.botJob }>{ children }</span>
);

interface AutomationChangeState {
	action?: 'pause' | 'resume' | 'delete';
	isPending: boolean;
	error: Error | null;
}

function AutomationRow( {
	automation: { name, reads, last, paused },
	bot,
	when,
	details,
	failed,
	change,
	onChange,
	onOpenChat,
	onEdit,
}: {
	automation: Pick< Automation, 'name' | 'reads' | 'last' | 'paused' >;
	bot?: { name: string; icon?: string };
	when: string;
	details?: ReactNode;
	failed?: boolean;
	change: AutomationChangeState;
	onChange: ( action: 'pause' | 'resume' | 'delete' ) => void;
	onOpenChat?: () => void;
	onEdit?: () => void;
} ) {
	const [ deleting, setDeleting ] = useState( false );
	// Shows the choice while the bots' WordPress saves it.
	const isOn =
		change.isPending && change.action && change.action !== 'delete'
			? change.action === 'resume'
			: ! paused;
	return (
		<SettingsRow
			title={ name }
			showCopyLink={ false }
			icon={ bot && <BotAvatar name={ bot.name } icon={ bot.icon } /> }
			error={
				change.error
					? knownErrorDescription( change.error ) ?? errorMessage( change.error )
					: undefined
			}
			description={
				<>
					<Line>
						{ bot
							? sprintf(
									/* translators: 1: a bot's name. 2: a schedule, like "Every Monday at 9:00". */
									__( '%1$s · %2$s' ),
									bot.name,
									when
							  )
							: when }
					</Line>
					{ reads && (
						<Line>
							{ sprintf(
								/* translators: %s: a web address. */
								__( 'Reads what’s new at %s' ),
								reads
							) }
						</Line>
					) }
					{ details }
					<Line>
						{ last ? (
							<RelativeTime
								timestamp={ last * 1000 }
								active
								formatLabel={ ( time ) =>
									sprintf(
										failed
											? /* translators: %s: how long ago, like "2 hours ago". */
											  __( 'Last run failed: %s' )
											: /* translators: %s: how long ago, like "2 hours ago". */
											  __( 'Last run: %s' ),
										time
									)
								}
							/>
						) : (
							__( 'Hasn’t run yet' )
						) }
					</Line>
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
				onChange={ ( on ) => onChange( on ? 'resume' : 'pause' ) }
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
					{ onEdit && (
						<Menu.Item onClick={ onEdit }>
							<PencilIcon />
							{ __( 'Edit' ) }
						</Menu.Item>
					) }
					{ onOpenChat && (
						<Menu.Item onClick={ onOpenChat }>
							<ChatIcon />
							{ __( 'Open chat' ) }
						</Menu.Item>
					) }
					{ ( onEdit || onOpenChat ) && <Menu.Separator /> }
					<Menu.Item destructive onClick={ () => setDeleting( true ) }>
						<TrashIcon />
						{ __( 'Delete' ) }
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
			{ deleting && (
				<DeleteAutomationDialog
					name={ name }
					onDelete={ () => onChange( 'delete' ) }
					onClose={ () => setDeleting( false ) }
				/>
			) }
		</SettingsRow>
	);
}

// Added by asking a bot in a chat.
function LocalAutomations() {
	const { data: bots } = useOrganizationBots( { enabled: true } );
	const { data: automations } = useAutomations();
	const { data: sessions } = useSessions();
	const change = useChangeAutomation();
	const navigate = useNavigate();
	return (
		<SettingsGroup
			title={ __( 'On this computer' ) }
			description={ __( 'What your bots do on a schedule while WordPress Studio is open.' ) }
		>
			<SettingsRow
				title={ __( 'Add an automation' ) }
				description={ __(
					'Ask a bot in a chat, for example “Every Monday, list my drafts.” Ask it to change one, too.'
				) }
			/>
			{ automations?.map( ( automation ) => {
				const { id } = automation;
				const chat = sessions?.find( ( session ) => session.id === automation.chat );
				const changed = change.variables?.id === id;
				return (
					<AutomationRow
						key={ id }
						automation={ automation }
						bot={ bots?.find( ( candidate ) => candidate.id === automation.bot ) }
						when={ automation.when }
						details={
							chat && (
								<Line>
									{ sprintf(
										/* translators: %s: a chat's title. */
										__( 'Replies in “%s”' ),
										getSessionTitle( chat )
									) }
								</Line>
							)
						}
						change={ {
							action: changed ? change.variables?.action : undefined,
							isPending: change.isPending,
							error: changed ? change.error : null,
						} }
						onChange={ ( action ) => change.mutate( { id, action } ) }
						onOpenChat={
							chat &&
							( () =>
								void navigate( {
									to: '/sessions/$sessionId',
									params: { sessionId: chat.id },
								} ) )
						}
					/>
				);
			} ) }
		</SettingsGroup>
	);
}

function EditSiteAutomationDialog( {
	site,
	automation,
	onClose,
}: {
	site: SiteDetails;
	automation: SiteAutomation;
	onClose: () => void;
} ) {
	const id = useId();
	const save = useEditSiteAutomation( site );
	const [ initial ] = useState( automation );
	const [ name, setName ] = useState( initial.name );
	const [ message, setMessage ] = useState( initial.message );
	const changes = {
		...( name.trim() !== initial.name && { name: name.trim() } ),
		...( message !== initial.message && { message } ),
	};
	const canSave = !! name.trim() && !! message.trim() && Object.keys( changes ).length > 0;
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! save.isPending && onClose() }>
			<DialogContent layout="compact" className={ styles.automationDialog }>
				<DialogHeader>
					<DialogTitle>{ __( 'Edit automation' ) }</DialogTitle>
					<DialogDescription>
						{ sprintf(
							/* translators: %s: a site's name. */
							__( 'Runs on %s. Changes apply from the next run.' ),
							getRemoteSiteName( site )
						) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( canSave && ! save.isPending ) {
							save.mutate(
								{ automation: initial.id, step: initial.step, ...changes },
								{ onSuccess: onClose }
							);
						}
					} }
				>
					<Field>
						<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Name' ) }</FieldLabel>
						<Input
							id={ `${ id }-name` }
							autoComplete="off"
							value={ name }
							disabled={ save.isPending }
							onChange={ ( event ) => setName( event.target.value ) }
						/>
					</Field>
					<Field>
						<FieldLabel htmlFor={ `${ id }-message` }>
							{ __( 'What should the bot do?' ) }
						</FieldLabel>
						<Textarea
							id={ `${ id }-message` }
							autoFocus
							sizing="fixed"
							rows={ 16 }
							value={ message }
							disabled={ save.isPending }
							aria-describedby={ `${ id }-hint` }
							onChange={ ( event ) => setMessage( event.target.value ) }
						/>
						<FieldDescription id={ `${ id }-hint` }>
							{ initial.message.includes( '{{' )
								? __(
										'The bot gets this message on each run. Parts like {{content}} are filled in with what came in.'
								  )
								: __( 'The bot gets this message on each run.' ) }
						</FieldDescription>
					</Field>
					{ save.error && (
						<Alert variant="destructive">
							<AlertTitle>{ __( 'Couldn’t save automation' ) }</AlertTitle>
							<AlertDescription>
								{ knownErrorDescription( save.error ) ?? errorMessage( save.error ) }
							</AlertDescription>
						</Alert>
					) }
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ save.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button
							variant="accent"
							type="submit"
							loading={ save.isPending }
							disabled={ ! canSave }
						>
							{ __( 'Save' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function SiteAutomationRow( {
	site,
	automation,
}: {
	site: SiteDetails;
	automation: SiteAutomation;
} ) {
	const change = useChangeSiteAutomation( site );
	const agents = useConversationAgents( site );
	const locale = useUserLocale();
	const navigate = useNavigate();
	const [ editing, setEditing ] = useState( false );
	const { id, bot, conversation, schedule, paused, ownerLeft, next, failed } = automation;
	return (
		<>
			<AutomationRow
				automation={ automation }
				bot={ agents?.find( ( agent ) => agent.id === bot ) }
				when={ describeSchedule( schedule, locale ) }
				details={
					<>
						<Line>{ getRemoteSiteName( site ) }</Line>
						{ ownerLeft && (
							<Line>
								{ __(
									'Paused because its owner left the site. If you resume it, it runs with your permissions.'
								) }
							</Line>
						) }
						{ next && ! paused && (
							<Line>
								{ sprintf(
									/* translators: %s: a day and time, like "Mon, Jan 4, 9:00 AM". */
									__( 'Next run: %s' ),
									new Intl.DateTimeFormat( locale, {
										weekday: 'short',
										month: 'short',
										day: 'numeric',
										hour: 'numeric',
										minute: 'numeric',
									} ).format( next * 1000 )
								) }
							</Line>
						) }
					</>
				}
				failed={ failed }
				change={ { action: change.variables?.change, ...change } }
				onChange={ ( action ) => change.mutate( { automation: id, change: action } ) }
				onOpenChat={
					conversation
						? () =>
								void navigate( {
									to: '/sites/$siteId/conversations/$conversationId',
									params: { siteId: site.id, conversationId: conversation },
								} )
						: undefined
				}
				onEdit={ () => setEditing( true ) }
			/>
			{ editing && (
				<EditSiteAutomationDialog
					site={ site }
					automation={ automation }
					onClose={ () => setEditing( false ) }
				/>
			) }
		</>
	);
}

// Each site lists its own to the people it lets manage them.
function SiteAutomations() {
	const listings = useSiteAutomations( useLiveBotSites() );
	const shown = listings.filter( ( { data, error } ) => data?.length || error );
	if ( ! shown.length ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'On your live sites' ) }
			description={ __( 'These run on the site, also when your computer is off.' ) }
		>
			{ shown.map( ( { site, data, isFetching, refetch } ) =>
				data ? (
					data.map( ( automation ) => (
						<SiteAutomationRow
							key={ `${ site.id }:${ automation.id }` }
							site={ site }
							automation={ automation }
						/>
					) )
				) : (
					<SettingsRow
						key={ site.id }
						title={ getRemoteSiteName( site ) }
						showCopyLink={ false }
						error={ __( 'Couldn’t load this site’s automations' ) }
					>
						<Button loading={ isFetching } onClick={ () => void refetch() }>
							{ __( 'Retry' ) }
						</Button>
					</SettingsRow>
				)
			) }
		</SettingsGroup>
	);
}

/** What the bots do by themselves, on this computer and on live sites. */
export function AutomationsPanel() {
	return (
		<div className={ styles.preferencesPanel }>
			<LocalAutomations />
			<SiteAutomations />
		</div>
	);
}
