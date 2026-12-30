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
import { ChatIcon, EllipsisVerticalIcon, PencilIcon, PlayIcon, TrashIcon } from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Fragment, useId, useRef, useState } from 'react';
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
	useSiteWorkflows,
} from '@/data/queries/use-site-automations';
import { useConversationAgents } from '@/data/queries/use-site-conversations';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { RelativeTime } from '@/features/site-card';
import { getSessionTitle } from '@/lib/chat-mention';
import { describeSchedule, parseSchedule, toCron, weekdayName } from './automation-schedule';
import { BotAvatar } from './bot-avatar';
import { SettingsGroup, SettingsRow, SettingsSelect, SettingsToggle } from './rows';
import styles from './style.module.css';
import type { Automation, SiteDetails } from '@/data/core';
import type { SiteAutomation, SiteWorkflow } from '@studio/providers';
import type { ReactNode } from 'react';

function DeleteAutomationDialog( {
	name,
	keeps,
	onDelete,
	onClose,
}: {
	name: string;
	keeps: string;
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
						{ sprintf(
							/* translators: %s: a sentence saying what stays, like "Its replies stay in the chat." */
							__( 'It won’t run again. %s You can’t undo this.' ),
							keeps
						) }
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
	action?: 'pause' | 'resume' | 'delete' | 'run';
	isPending: boolean;
	error: Error | null;
}

function AutomationRow( {
	automation: { name, reads, last, paused },
	bot,
	group,
	when,
	details,
	failed,
	running,
	keeps = __( 'Its replies stay in the chat.' ),
	change,
	onChange,
	onOpenChat,
	onEdit,
	onRun,
}: {
	automation: Pick< Automation, 'name' | 'reads' | 'last' | 'paused' >;
	bot?: { name: string; icon?: string };
	// What it's filed under, for one without a bot.
	group?: string;
	when: string;
	details?: ReactNode;
	failed?: boolean;
	running?: boolean;
	// What stays when it's deleted.
	keeps?: string;
	change: AutomationChangeState;
	onChange: ( action: 'pause' | 'resume' | 'delete' ) => void;
	onOpenChat?: () => void;
	onEdit?: () => void;
	onRun?: () => void;
} ) {
	const [ deleting, setDeleting ] = useState( false );
	const owner = bot?.name ?? group;
	// Shows the choice while the bots' WordPress saves it.
	const isOn =
		( change.action === 'resume' || change.action === 'pause' ) && change.isPending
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
						{ owner
							? sprintf(
									/* translators: 1: a bot's name, or a group's. 2: a schedule, like "Every Monday at 9:00". */
									__( '%1$s · %2$s' ),
									owner,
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
						{ running ? (
							__( 'Running…' )
						) : last ? (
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
					{ onRun && (
						<Menu.Item disabled={ running } onClick={ onRun }>
							<PlayIcon />
							{ __( 'Run now' ) }
						</Menu.Item>
					) }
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
					{ ( onRun || onEdit || onOpenChat ) && <Menu.Separator /> }
					<Menu.Item destructive onClick={ () => setDeleting( true ) }>
						<TrashIcon />
						{ __( 'Delete' ) }
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
			{ deleting && (
				<DeleteAutomationDialog
					name={ name }
					keeps={ keeps }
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

// Reports a cron expression on the site's clock, or nothing while the time is incomplete.
function ScheduleField( {
	initial,
	disabled,
	onChange,
}: {
	initial: string;
	disabled: boolean;
	onChange: ( schedule: string ) => void;
} ) {
	const id = useId();
	const locale = useUserLocale();
	const [ simple, setSimple ] = useState( () => parseSchedule( initial ) );
	const repeats = [
		// One the form can't show stays as it is until the person picks another.
		...( parseSchedule( initial )
			? []
			: [ { value: 'other' as const, label: describeSchedule( initial, locale ) } ] ),
		{ value: 'hour' as const, label: __( 'Every hour' ) },
		{ value: 'day' as const, label: __( 'Every day' ) },
		{ value: 'weekday' as const, label: __( 'Every weekday' ) },
		{ value: 'week' as const, label: __( 'Every week' ) },
	];
	const update = ( next: typeof simple ) => {
		setSimple( next );
		onChange( ! next ? initial : next.time ? toCron( next ) : '' );
	};
	return (
		<Field>
			<FieldLabel htmlFor={ simple && simple.repeat !== 'hour' ? `${ id }-time` : undefined }>
				{ __( 'When should it run?' ) }
			</FieldLabel>
			<div className={ styles.automationSchedule }>
				<SettingsSelect
					label={ __( 'Repeat' ) }
					value={ simple?.repeat ?? 'other' }
					options={ repeats }
					disabled={ disabled }
					onChange={ ( repeat ) =>
						update(
							repeat === 'other' ? undefined : { time: '09:00', day: '1', ...simple, repeat }
						)
					}
				/>
				{ simple?.repeat === 'week' && (
					<SettingsSelect
						label={ __( 'Day' ) }
						value={ simple.day }
						options={ [ '1', '2', '3', '4', '5', '6', '0' ].map( ( day ) => ( {
							value: day,
							label: weekdayName( day, locale ),
						} ) ) }
						disabled={ disabled }
						onChange={ ( day ) => update( { ...simple, day } ) }
					/>
				) }
				{ simple && simple.repeat !== 'hour' && (
					<Input
						id={ `${ id }-time` }
						type="time"
						aria-label={ __( 'Time' ) }
						value={ simple.time }
						disabled={ disabled }
						onChange={ ( event ) => update( { ...simple, time: event.target.value } ) }
					/>
				) }
			</div>
			{ simple && simple.repeat !== 'hour' && (
				<FieldDescription>{ __( 'In the site’s time zone.' ) }</FieldDescription>
			) }
		</Field>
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
	const [ schedule, setSchedule ] = useState( initial.schedule );
	const changes = {
		...( name.trim() !== initial.name && { name: name.trim() } ),
		...( message !== initial.message && { message } ),
		...( schedule && schedule !== initial.schedule && { schedule } ),
	};
	const canSave =
		!! name.trim() && !! message.trim() && !! schedule && Object.keys( changes ).length > 0;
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
					{ initial.schedule !== 'webhook' && (
						<ScheduleField
							initial={ initial.schedule }
							disabled={ save.isPending }
							onChange={ setSchedule }
						/>
					) }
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
	automation: SiteAutomation | SiteWorkflow;
} ) {
	const workflow = 'step' in automation ? undefined : automation;
	const change = useChangeSiteAutomation( site );
	const agents = useConversationAgents( site );
	const locale = useUserLocale();
	const navigate = useNavigate();
	const [ editing, setEditing ] = useState( false );
	const { bot, conversation } = workflow ? {} : ( automation as SiteAutomation );
	const { id, schedule, paused, ownerLeft, next, failed, running } = automation;
	return (
		<>
			<AutomationRow
				automation={ automation }
				bot={ agents?.find( ( agent ) => agent.id === bot ) }
				when={ describeSchedule( schedule, locale ) }
				group={ workflow?.group }
				details={
					<>
						{ ! workflow && <Line>{ getRemoteSiteName( site ) }</Line> }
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
				running={ running }
				keeps={ workflow && __( 'What it made stays on the site.' ) }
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
				onEdit={ workflow ? undefined : () => setEditing( true ) }
				// It would have nobody's permissions, or nothing from the service that starts it.
				onRun={
					ownerLeft || schedule === 'webhook'
						? undefined
						: () => change.mutate( { automation: id, change: 'run' } )
				}
			/>
			{ editing && 'step' in automation && (
				<EditSiteAutomationDialog
					site={ site }
					automation={ automation }
					onClose={ () => setEditing( false ) }
				/>
			) }
		</>
	);
}

// Rows shown at once. A site can have more than a thousand.
const PAGE = 50;

function WorkflowsDialog( {
	site,
	workflows,
	onClose,
}: {
	site: SiteDetails;
	workflows: SiteWorkflow[];
	onClose: () => void;
} ) {
	const [ search, setSearch ] = useState( '' );
	const [ limit, setLimit ] = useState( PAGE );
	const wanted = search.trim().toLowerCase();
	const found = workflows.filter( ( { name, group } ) =>
		`${ name } ${ group ?? '' }`.toLowerCase().includes( wanted )
	);
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" className={ styles.automationDialog }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: a site's name. */
							__( 'Other automations on %s' ),
							getRemoteSiteName( site )
						) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'These do their work without messaging a bot. Failed ones come first.' ) }
					</DialogDescription>
				</DialogHeader>
				<Input
					type="search"
					aria-label={ __( 'Search automations' ) }
					placeholder={ __( 'Search automations' ) }
					value={ search }
					onChange={ ( event ) => {
						setSearch( event.target.value );
						setLimit( PAGE );
					} }
				/>
				<div className={ styles.workflowList }>
					{ found.slice( 0, limit ).map( ( workflow ) => (
						<SiteAutomationRow key={ workflow.id } site={ site } automation={ workflow } />
					) ) }
					{ ! found.length && <p role="status">{ __( 'No automations found.' ) }</p> }
					{ found.length > limit && (
						<Button onClick={ () => setLimit( limit + PAGE ) }>{ __( 'Show more' ) }</Button>
					) }
				</div>
			</DialogContent>
		</Dialog>
	);
}

// What a person may need to look at comes first.
const rank = ( { failed, paused, ownerLeft }: SiteWorkflow ) =>
	failed && ! paused ? 0 : ownerLeft ? 1 : 2;

// They can be many and need no bot, so they share a row.
function SiteWorkflowsRow( { site, workflows }: { site: SiteDetails; workflows: SiteWorkflow[] } ) {
	const [ open, setOpen ] = useState( false );
	const locale = useUserLocale();
	const count = ( value: number ) => new Intl.NumberFormat( locale ).format( value );
	const failing = workflows.filter( ( workflow ) => rank( workflow ) === 0 ).length;
	return (
		<SettingsRow
			title={ __( 'Other automations' ) }
			showCopyLink={ false }
			description={
				<>
					<Line>{ getRemoteSiteName( site ) }</Line>
					<Line>
						{ sprintf(
							/* translators: %s: a number. */
							_n(
								'%s runs without messaging a bot',
								'%s run without messaging a bot',
								workflows.length
							),
							count( workflows.length )
						) }
					</Line>
					{ failing > 0 && (
						<Line>
							{ sprintf(
								/* translators: %s: a number. */
								_n( '%s failed on its last run', '%s failed on their last run', failing ),
								count( failing )
							) }
						</Line>
					) }
				</>
			}
		>
			<Button
				aria-label={ sprintf(
					/* translators: %s: a site's name. */
					__( 'View other automations on %s' ),
					getRemoteSiteName( site )
				) }
				onClick={ () => setOpen( true ) }
			>
				{ __( 'View' ) }
			</Button>
			{ open && (
				<WorkflowsDialog
					site={ site }
					workflows={ [ ...workflows ].sort(
						( a, b ) =>
							rank( a ) - rank( b ) || a.name.localeCompare( b.name, locale, { numeric: true } )
					) }
					onClose={ () => setOpen( false ) }
				/>
			) }
		</SettingsRow>
	);
}

// Each site lists its own to the people it lets manage them.
function SiteAutomations() {
	const sites = useLiveBotSites();
	const everything = useSiteWorkflows( sites );
	const listings = useSiteAutomations( sites ).map( ( listing, index ) => ( {
		...listing,
		workflows: listing.data
			? everything[ index ]?.filter(
					( { id } ) => ! listing.data!.some( ( automation ) => automation.id === id )
			  )
			: undefined,
	} ) );
	const shown = listings.filter(
		( { data, error, workflows } ) => data?.length || workflows?.length || error
	);
	if ( ! shown.length ) {
		return null;
	}
	return (
		<SettingsGroup
			title={ __( 'On your live sites' ) }
			description={ __( 'These run on the site, also when your computer is off.' ) }
		>
			{ shown.map( ( { site, data, workflows, isFetching, refetch } ) =>
				data ? (
					<Fragment key={ site.id }>
						{ data.map( ( automation ) => (
							<SiteAutomationRow key={ automation.id } site={ site } automation={ automation } />
						) ) }
						{ !! workflows?.length && <SiteWorkflowsRow site={ site } workflows={ workflows } /> }
					</Fragment>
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
