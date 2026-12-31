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
	Spinner,
	Textarea,
} from '@studio/ds';
import { ChatIcon, EllipsisVerticalIcon, PencilIcon, PlayIcon, TrashIcon } from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, _n, sprintf } from '@wordpress/i18n';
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
	useSiteAutomationMessage,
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
import type { SiteAutomation } from '@studio/providers';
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
	does = bot?.name,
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
	// The bot's name when left out.
	does?: string;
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
						{ does
							? sprintf(
									/* translators: 1: a bot's name, or what an automation does, like "Reddit → Posts". 2: a schedule, like "Every Monday at 9:00". */
									__( '%1$s · %2$s' ),
									does,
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

const address = ( url?: string ) =>
	( url ?? '' )
		.replace( /^https?:\/\//i, '' )
		.replace( /\/$/, '' )
		.toLowerCase();

// An automation, the site it's on, and the connection that reaches that site.
interface Listed {
	key: string;
	connection: SiteDetails;
	on: string;
	siteName: string;
	automation: SiteAutomation;
}

function EditSiteAutomationDialog( {
	listed: { connection, on, siteName, automation },
	onClose,
}: {
	listed: Listed;
	onClose: () => void;
} ) {
	const id = useId();
	const save = useEditSiteAutomation( connection );
	const [ initial ] = useState( automation );
	const saved = useSiteAutomationMessage(
		connection,
		initial.asks && { automation: initial.id, on, ...initial.asks }
	);
	const [ name, setName ] = useState( initial.name );
	const [ written, setMessage ] = useState< string >();
	const [ schedule, setSchedule ] = useState( initial.schedule );
	const message = written ?? saved.data;
	const changes = {
		...( name.trim() !== initial.name && { name: name.trim() } ),
		...( message && message !== saved.data && { ...initial.asks, message } ),
		...( schedule && schedule !== initial.schedule && { schedule } ),
	};
	const canSave =
		!! name.trim() &&
		( written === undefined || !! written.trim() ) &&
		!! schedule &&
		Object.keys( changes ).length > 0;
	const forBot = initial.asks?.of === 'message';
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! save.isPending && onClose() }>
			<DialogContent layout="compact" className={ styles.automationDialog }>
				<DialogHeader>
					<DialogTitle>{ __( 'Edit automation' ) }</DialogTitle>
					<DialogDescription>
						{ sprintf(
							/* translators: %s: a site's name. */
							__( 'Runs on %s. Changes apply from the next run.' ),
							siteName
						) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( canSave && ! save.isPending ) {
							save.mutate( { automation: initial.id, on, ...changes }, { onSuccess: onClose } );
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
					{ initial.asks && saved.isPending && (
						<p role="status" className={ styles.botAccessLoading }>
							<Spinner />
							{ __( 'Loading what it’s asked…' ) }
						</p>
					) }
					{ saved.error && (
						<Alert variant="destructive">
							<AlertTitle>{ __( 'Couldn’t load what it’s asked' ) }</AlertTitle>
							<AlertDescription>
								{ knownErrorDescription( saved.error ) ?? errorMessage( saved.error ) }
							</AlertDescription>
						</Alert>
					) }
					{ saved.data === null && (
						<FieldDescription>
							{ __( 'It takes turns with several instructions, which can’t be edited here.' ) }
						</FieldDescription>
					) }
					{ typeof message === 'string' && (
						<Field>
							<FieldLabel htmlFor={ `${ id }-message` }>
								{ forBot ? __( 'What should the bot do?' ) : __( 'What should AI do?' ) }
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
								{ ! forBot
									? __( 'AI follows this on each run, with what the automation read.' )
									: saved.data?.includes( '{{' )
									? __(
											'The bot gets this message on each run. Parts like {{content}} are filled in with what came in.'
									  )
									: __( 'The bot gets this message on each run.' ) }
							</FieldDescription>
						</Field>
					) }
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

/** What an automation does, like "Reddit → News Wire (drafts)". */
function describeWork( { source, destination, asks }: SiteAutomation ): string | undefined {
	if ( ! destination ) {
		return asks?.of === 'message' ? __( 'Sends a message' ) : source;
	}
	const { name, postType, status } = destination;
	const where =
		postType && status === 'draft'
			? sprintf(
					/* translators: %s: a kind of post, like "Posts". */
					__( '%s (drafts)' ),
					postType
			  )
			: postType ?? name;
	return sprintf(
		/* translators: 1: what an automation reads, like "Reddit". 2: where the result goes, like "Posts". */
		__( '%1$s → %2$s' ),
		source ?? __( 'AI' ),
		where
	);
}

function SiteAutomationRow( { listed }: { listed: Listed } ) {
	const { connection, on, siteName, automation } = listed;
	const change = useChangeSiteAutomation( connection );
	const agents = useConversationAgents( connection );
	const locale = useUserLocale();
	const navigate = useNavigate();
	const [ editing, setEditing ] = useState( false );
	const { id, conversation, group, schedule, paused, ownerLeft, next, failed, running } =
		automation;
	const bot = agents?.find( ( agent ) => agent.id === automation.bot );
	// The connection only opens chats on its own site.
	const canOpenChat = !! conversation && on === address( connection.url );
	const apply = ( action: 'pause' | 'resume' | 'delete' | 'run' ) =>
		change.mutate( { automation: id, on, change: action } );
	return (
		<>
			<AutomationRow
				automation={ automation }
				bot={ bot }
				does={ bot?.name ?? describeWork( automation ) }
				when={ describeSchedule( schedule, locale ) }
				details={
					<>
						<Line>
							{ group
								? sprintf(
										/* translators: 1: a site's name. 2: a group of automations, like "Austin Events". */
										__( '%1$s · %2$s' ),
										siteName,
										group
								  )
								: siteName }
						</Line>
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
				keeps={ conversation ? undefined : __( 'What it made stays on the site.' ) }
				change={ { action: change.variables?.change, ...change } }
				onChange={ apply }
				onOpenChat={
					canOpenChat
						? () =>
								void navigate( {
									to: '/sites/$siteId/conversations/$conversationId',
									params: { siteId: connection.id, conversationId: conversation },
								} )
						: undefined
				}
				onEdit={ () => setEditing( true ) }
				// It would have nobody's permissions, or nothing from the service that starts it.
				onRun={ ownerLeft || schedule === 'webhook' ? undefined : () => apply( 'run' ) }
			/>
			{ editing && (
				<EditSiteAutomationDialog listed={ listed } onClose={ () => setEditing( false ) } />
			) }
		</>
	);
}

// Rows shown on the page when there are more than fit there, and at once in the full list.
const FEW = 5;
const PAGE = 50;

const hasFailed = ( { automation: { failed, paused } }: Listed ) => failed && ! paused;

// What a person may need to look at, then what people set up, then what the site does on its own.
const rank = ( listed: Listed ) => {
	const { ownerLeft, owned, bot } = listed.automation;
	return hasFailed( listed ) ? 0 : ownerLeft ? 1 : owned || bot ? 2 : 3;
};

function AllAutomationsDialog( {
	automations,
	onClose,
}: {
	automations: Listed[];
	onClose: () => void;
} ) {
	const [ search, setSearch ] = useState( '' );
	const [ limit, setLimit ] = useState( PAGE );
	const wanted = search.trim().toLowerCase();
	const found = automations.filter( ( { siteName, on, automation } ) =>
		[ automation.name, automation.group, siteName, on, describeWork( automation ) ]
			.join( ' ' )
			.toLowerCase()
			.includes( wanted )
	);
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" className={ styles.automationDialog }>
				<DialogHeader>
					<DialogTitle>{ __( 'Automations on your live sites' ) }</DialogTitle>
					<DialogDescription>{ __( 'Failed ones come first.' ) }</DialogDescription>
				</DialogHeader>
				<Input
					type="search"
					aria-label={ __( 'Search automations' ) }
					placeholder={ __( 'Search by name, site or what it does' ) }
					value={ search }
					onChange={ ( event ) => {
						setSearch( event.target.value );
						setLimit( PAGE );
					} }
				/>
				<div className={ styles.automationList }>
					{ found.slice( 0, limit ).map( ( listed ) => (
						<SiteAutomationRow key={ listed.key } listed={ listed } />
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

// Each site lists its own to the people it lets manage them, and those of the rest of its network.
function SiteAutomations() {
	const listings = useSiteAutomations( useLiveBotSites() );
	const locale = useUserLocale();
	const [ showsAll, setShowsAll ] = useState( false );
	const connected = listings.map( ( { site } ) => address( site.url ) );
	const answered = listings.flatMap( ( { site: connection, data } ) =>
		( data ?? [] )
			// A site of a network can also be connected by itself, and then lists its own.
			.filter( ( { site } ) => site === address( connection.url ) || ! connected.includes( site ) )
			.map( ( listed ) => ( { connection, ...listed } ) )
	);
	const automations = answered
		.flatMap( ( { connection, site: on, name, automations: found } ) =>
			found.map( ( automation ): Listed => {
				const siteName = getRemoteSiteName( { name, url: `https://${ on }` } );
				return { key: `${ on } ${ automation.id }`, connection, on, siteName, automation };
			} )
		)
		.sort(
			( a, b ) =>
				rank( a ) - rank( b ) ||
				a.automation.name.localeCompare( b.automation.name, locale, { numeric: true } )
		);
	const problems = [
		...listings
			.filter( ( { data, error } ) => ! data && error )
			.map( ( listing ) => ( { ...listing, name: getRemoteSiteName( listing.site ) } ) ),
		...answered
			.filter( ( { failed } ) => failed )
			.flatMap( ( { connection, name } ) =>
				listings
					.filter( ( { site } ) => site.id === connection.id )
					.map( ( listing ) => ( { ...listing, name } ) )
			),
	];
	if ( ! automations.length && ! problems.length ) {
		return null;
	}
	const failing = automations.filter( hasFailed ).length;
	const count = ( value: number ) => new Intl.NumberFormat( locale ).format( value );
	// One more row for the button isn't worth hiding one or two.
	const hides = automations.length > FEW + 2;
	return (
		<SettingsGroup
			title={ __( 'On your live sites' ) }
			description={ __( 'These run on the site, also when your computer is off.' ) }
		>
			{ problems.map( ( { site, name, error, isFetching, refetch } ) => (
				<SettingsRow
					key={ `${ site.id } ${ name }` }
					title={ name }
					showCopyLink={ false }
					description={
						error ? knownErrorDescription( error ) ?? errorMessage( error ) : undefined
					}
					error={ __( 'Couldn’t load this site’s automations' ) }
				>
					<Button loading={ isFetching } onClick={ () => void refetch() }>
						{ __( 'Retry' ) }
					</Button>
				</SettingsRow>
			) ) }
			{ automations.slice( 0, hides ? FEW : undefined ).map( ( listed ) => (
				<SiteAutomationRow key={ listed.key } listed={ listed } />
			) ) }
			{ hides && (
				<SettingsRow
					title={ sprintf(
						/* translators: %s: a number. */
						_n( '%s automation', '%s automations', automations.length ),
						count( automations.length )
					) }
					showCopyLink={ false }
					description={
						failing > 0
							? sprintf(
									/* translators: %s: a number. */
									_n( '%s failed on its last run', '%s failed on their last run', failing ),
									count( failing )
							  )
							: undefined
					}
				>
					<Button onClick={ () => setShowsAll( true ) }>{ __( 'View all' ) }</Button>
				</SettingsRow>
			) }
			{ showsAll && (
				<AllAutomationsDialog automations={ automations } onClose={ () => setShowsAll( false ) } />
			) }
		</SettingsGroup>
	);
}

/** What bots and sites do by themselves, on this computer and on live sites. */
export function AutomationsPanel() {
	return (
		<div className={ styles.preferencesPanel }>
			<LocalAutomations />
			<SiteAutomations />
		</div>
	);
}
