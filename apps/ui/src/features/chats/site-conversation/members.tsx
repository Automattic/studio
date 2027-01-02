import {
	Alert,
	AlertDescription,
	AlertDialog,
	AlertTitle,
	Button,
	CollapsiblePanel,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Spinner,
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsTrigger,
	ToolbarButton,
} from '@studio/ds';
import { useMutation } from '@tanstack/react-query';
import { ChevronDownIcon, PlusIcon, UsersIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	useRef,
	useState,
	type ComponentProps,
	type FormEvent,
	type ReactNode,
	type RefObject,
} from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { memberKey } from '@/data/queries/use-site-members';
import { ConfirmDialog } from '@/features/dialogs';
import { MemberName } from '../member-name';
import { AddMembers, type ManageMembers } from './add-members';
import { BotAnswers, effectiveAnswers, isRuleDraft } from './bot-answers';
import styles from './style.module.css';
import type { SiteBotPolicy, SiteMember, SiteMembers } from '@studio/providers';

type Bot = Extract< SiteMember, { type: 'bot' } >;
type Changes = Record< string, SiteBotPolicy | null >;
type Draft = {
	answers: SiteBotPolicy;
	baseline: SiteBotPolicy;
	reset?: boolean;
	ruleText?: string;
	editingRule?: boolean;
	preset?: boolean;
};
type Filter = 'all' | SiteMember[ 'type' ];

const filterOptions = (): { value: Filter; label: string }[] => [
	{ value: 'all', label: __( 'All' ) },
	{ value: 'person', label: __( 'People' ) },
	{ value: 'bot', label: __( 'Bots' ) },
];

function ruleText( answers: SiteBotPolicy ) {
	return typeof answers.criteria === 'string' ? answers.criteria.trim() : '';
}

// Copy only the changed fields into the existing overrides, not into the inherited settings.
function changedPolicy( bot: Bot, draft: Draft ): SiteBotPolicy | null | undefined {
	if ( draft.reset ) return Object.keys( bot.overrides ).length ? null : undefined;
	const current = draft.baseline;
	const changes = Object.fromEntries(
		Object.entries( draft.answers ).flatMap( ( [ field, value ] ) => {
			const before = current[ field ];
			if ( field === 'criteria' && typeof value === 'string' ) {
				return typeof before === 'string' && value.trim() === before.trim()
					? []
					: [ [ field, value.trim() ] ];
			}
			if ( Array.isArray( value ) && Array.isArray( before ) ) {
				return value.length === before.length &&
					value.every( ( entry ) => before.includes( entry ) )
					? []
					: [ [ field, value ] ];
			}
			return Object.is( value, before ) ? [] : [ [ field, value ] ];
		} )
	);
	if ( draft.preset ) {
		for ( const field of [ 'respond', 'start', 'continue', 'criteria' ] ) {
			changes[ field ] = field === 'criteria' ? ruleText( draft.answers ) : draft.answers[ field ];
		}
	}
	return Object.keys( changes ).length ? { ...bot.overrides, ...changes } : undefined;
}

export function MembersButton( { children }: { children: ( close: () => void ) => ReactNode } ) {
	const [ open, setOpen ] = useState( false );
	return (
		<>
			<ToolbarButton
				aria-label={ __( 'Members' ) }
				title={ __( 'Members' ) }
				onClick={ () => setOpen( true ) }
			>
				<UsersIcon data-icon="inline-start" aria-hidden="true" />
				<span>{ __( 'Members' ) }</span>
			</ToolbarButton>
			{ open && children( () => setOpen( false ) ) }
		</>
	);
}

/** Says which part of a save failed, and why. */
class PartialSaveError extends Error {
	constructor(
		message: string,
		readonly reason: unknown
	) {
		super( message );
	}
}

const saveFailure = ( error: Error ) =>
	error instanceof PartialSaveError
		? { title: error.message, description: errorMessage( error.reason ) }
		: { title: __( 'Couldn’t save changes' ), description: error.message };

type SaveInput = { policies: Changes; saveReplies?: () => Promise< void > };
type SaveMembers = ReturnType< typeof useMutation< void, Error, SaveInput > >;

export function MembersDialog( {
	members,
	onSave,
	manage,
	showBotAccess = false,
	member,
	onClose,
	returnFocus,
	local = false,
	channelName,
	thread = false,
	everywhere = false,
	botsOnly = false,
	channelReplies,
	renderBotSettings,
	loadingLabel = __( 'Loading members…' ),
}: {
	members: { data?: SiteMembers; error?: Error | null };
	onSave?: ( policies: Changes, onSaved?: ( bot: string ) => void ) => Promise< void >;
	manage?: ManageMembers;
	showBotAccess?: boolean;
	/** The key of the member to start at. */
	member?: string;
	onClose: () => void;
	returnFocus?: RefObject< HTMLButtonElement | null >;
	local?: boolean;
	channelName?: string;
	thread?: boolean;
	everywhere?: boolean;
	botsOnly?: boolean;
	channelReplies?: {
		render: ( pending: boolean ) => ReactNode;
		save?: () => Promise< void >;
		canUpdate: boolean;
	};
	renderBotSettings?: ( bot: Bot ) => ReactNode;
	loadingLabel?: string;
} ) {
	const [ drafts, setDrafts ] = useState< Record< string, Draft > >( {} );
	const [ confirmingDiscard, setConfirmingDiscard ] = useState( false );
	const [ adding, setAdding ] = useState< boolean >();
	const keepEditing = useRef< HTMLButtonElement >( null );
	const closed = useRef( false );
	const close = () => {
		closed.current = true;
		onClose();
	};
	const save = useMutation( {
		mutationFn: async ( { policies, saveReplies }: SaveInput ) => {
			const forgetDraft = ( id: string ) =>
				setDrafts( ( current ) => {
					const next = { ...current };
					delete next[ id ];
					return next;
				} );
			const savePolicies = async () => {
				if ( ! Object.keys( policies ).length ) return;
				await onSave?.( policies, botsOnly ? forgetDraft : undefined );
			};
			if ( ! botsOnly ) return savePolicies();
			const [ answers, replies ] = await Promise.allSettled( [ savePolicies(), saveReplies?.() ] );
			if ( answers.status === 'rejected' )
				throw new PartialSaveError(
					replies.status === 'rejected'
						? __( 'Couldn’t save when or where bots answer' )
						: __( 'Couldn’t save when bots answer' ),
					answers.reason
				);
			if ( replies.status === 'rejected' )
				throw new PartialSaveError( __( 'Couldn’t save where bots answer' ), replies.reason );
		},
		onError: ( error ) => {
			if ( closed.current ) {
				const { title, description } = saveFailure( error );
				toast.error( title, { description } );
			}
		},
	} );
	const hasUnsavedText =
		onSave &&
		! save.isPending &&
		Object.values( drafts ).some(
			( draft ) =>
				draft.ruleText !== undefined && draft.ruleText.trim() !== ruleText( draft.baseline )
		);
	return (
		<Dialog
			open
			onOpenChange={ ( open ) => {
				if ( open ) return;
				if ( hasUnsavedText ) setConfirmingDiscard( true );
				else close();
			} }
		>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ adding
							? __( 'Add members' )
							: everywhere
							? __( 'When the bot answers' )
							: botsOnly
							? __( 'Bots in this channel' )
							: __( 'Members' ) }
					</DialogTitle>
					{ ! adding && ( everywhere || channelName || thread ) && (
						<DialogDescription>
							{ everywhere
								? local
									? __(
											'Everywhere on this computer, unless a channel or thread has its own setting.'
									  )
									: __( 'Everywhere on this site, unless a channel or thread has its own setting.' )
								: channelName
								? sprintf(
										/* translators: %s: channel name. */ __(
											'These settings apply to #%s and its threads.'
										),
										channelName
								  )
								: __( 'These settings apply to this thread only.' ) }
						</DialogDescription>
					) }
				</DialogHeader>
				{ members.data && manage && adding ? (
					<AddMembers
						manage={ manage }
						showBotAccess={ showBotAccess }
						members={ members.data.members }
						onDone={ () => setAdding( false ) }
					/>
				) : members.data || channelReplies ? (
					<Members
						data={ members.data }
						botsOnly={ botsOnly }
						channelReplies={ channelReplies }
						renderBotSettings={ renderBotSettings }
						status={
							! members.data &&
							( members.error ? (
								<Alert variant="destructive">
									<AlertTitle>{ __( 'Couldn’t load bots' ) }</AlertTitle>
									<AlertDescription>{ members.error.message }</AlertDescription>
								</Alert>
							) : (
								<p role="status" className={ styles.loading }>
									<Spinner />
									{ loadingLabel }
								</p>
							) )
						}
						local={ local }
						channel={ !! channelName }
						everywhere={ everywhere }
						startAt={ adding === undefined ? member : undefined }
						showBotAccess={ showBotAccess }
						manage={ members.data?.canUpdate ? manage : undefined }
						onAdd={ () => setAdding( true ) }
						focusAdd={ adding === false }
						settings={
							onSave && {
								drafts,
								onDraft: ( bot, edit ) =>
									setDrafts( ( current ) => ( {
										...current,
										[ bot.id ]: {
											...current[ bot.id ],
											baseline: current[ bot.id ]?.baseline ?? effectiveAnswers( bot.policy ),
											...edit,
										},
									} ) ),
								save,
								onSaved: close,
							}
						}
					/>
				) : members.error ? (
					<Alert variant="destructive">
						<AlertTitle>
							{ botsOnly ? __( 'Couldn’t load bots' ) : __( 'Couldn’t load members' ) }
						</AlertTitle>
						<AlertDescription>{ members.error.message }</AlertDescription>
					</Alert>
				) : (
					<p role="status" className={ styles.loading }>
						<Spinner />
						{ loadingLabel }
					</p>
				) }
				<AlertDialog open={ confirmingDiscard } onOpenChange={ setConfirmingDiscard }>
					<DialogContent layout="compact" initialFocus={ keepEditing }>
						<DialogHeader>
							<DialogTitle>{ __( 'Discard changes?' ) }</DialogTitle>
							<DialogDescription>
								{ __( 'What you wrote for your bots won’t be saved.' ) }
							</DialogDescription>
						</DialogHeader>
						<DialogFooter>
							<DialogClose render={ <Button ref={ keepEditing } variant="outline" /> }>
								{ __( 'Cancel' ) }
							</DialogClose>
							<Button variant="destructive" onClick={ close }>
								{ __( 'Discard' ) }
							</Button>
						</DialogFooter>
					</DialogContent>
				</AlertDialog>
			</DialogContent>
		</Dialog>
	);
}

function Members( {
	data,
	botsOnly,
	channelReplies,
	renderBotSettings,
	status,
	local,
	channel,
	everywhere,
	startAt,
	showBotAccess,
	manage,
	onAdd,
	focusAdd,
	settings,
}: {
	data?: SiteMembers;
	botsOnly: boolean;
	channelReplies?: ComponentProps< typeof MembersDialog >[ 'channelReplies' ];
	renderBotSettings?: ( bot: Bot ) => ReactNode;
	status?: ReactNode;
	local: boolean;
	channel: boolean;
	everywhere: boolean;
	startAt?: string;
	showBotAccess: boolean;
	manage?: ManageMembers;
	onAdd: () => void;
	focusAdd: boolean;
	settings?: {
		drafts: Record< string, Draft >;
		onDraft: ( bot: Bot, edit: Omit< Draft, 'baseline' > ) => void;
		save: SaveMembers;
		onSaved: () => void;
	};
} ) {
	const { members = [], canUpdate = false } = data ?? {};
	const { drafts = {}, save, onSaved } = settings ?? {};
	const [ filter, setFilter ] = useState< Filter >( 'all' );
	const [ openMember, setOpenMember ] = useState( startAt );
	const [ removing, setRemoving ] = useState< SiteMember >();
	const addButton = useRef< HTMLButtonElement >( null );
	const bots = members.filter( ( member ) => member.type === 'bot' );
	const hasBoth = ! botsOnly && bots.length > 0 && bots.length < members.length;
	const shown = ( botsOnly ? bots : members )
		.filter( ( { type } ) => ! hasBoth || filter === 'all' || type === filter )
		.sort( ( a, b ) => a.name.localeCompare( b.name ) );
	const changes = Object.fromEntries(
		bots.flatMap( ( bot ) => {
			const policy = drafts[ bot.id ] && changedPolicy( bot, drafts[ bot.id ] );
			return policy !== undefined ? [ [ bot.id, policy ] ] : [];
		} )
	);
	const missingRule = bots.some( ( { id } ) => {
		const draft = drafts[ id ];
		return draft?.editingRule && ! draft.reset && isRuleDraft( draft.answers );
	} );
	const saveReplies = channelReplies?.canUpdate ? channelReplies.save : undefined;
	const hasChanges = !! saveReplies || ( canUpdate && Object.keys( changes ).length > 0 );
	const submit = ( event: FormEvent ) => {
		if ( event.target !== event.currentTarget ) return;
		event.preventDefault();
		if ( save && ! save.isPending && ! ( canUpdate && missingRule ) && hasChanges )
			save.mutate( { policies: canUpdate ? changes : {}, saveReplies }, { onSuccess: onSaved } );
	};
	const editing = shown.some(
		( { type, id } ) => type === 'bot' && memberKey( { type, id } ) === openMember
	);
	return (
		<form className={ styles.members } onSubmit={ submit }>
			{ channelReplies?.render( !! save?.isPending ) }
			{ status }
			{ botsOnly && data && ! bots.length && <p>{ __( 'There are no bots in this channel.' ) }</p> }
			{ hasBoth && (
				<Tabs value={ filter } onValueChange={ setFilter }>
					<TabsList variant="scope" aria-label={ __( 'Show' ) }>
						{ filterOptions().map( ( { value, label } ) => (
							<TabsTrigger key={ value } value={ value }>
								{ label }
							</TabsTrigger>
						) ) }
						<TabsScopeIndicator />
					</TabsList>
				</Tabs>
			) }
			{ ( shown.length > 0 || ! botsOnly ) && (
				<ul className={ styles.list }>
					{ shown.map( ( member ) => {
						const key = memberKey( member );
						const row = {
							member,
							showBotAccess,
							open: openMember === key,
							autoFocus: startAt === key,
							onToggle: () => setOpenMember( openMember === key ? undefined : key ),
						};
						const remove = manage?.canRemove( member ) ? (
							<Button
								variant="outline"
								className={ styles.remove }
								disabled={ save?.isPending }
								onClick={ () => setRemoving( member ) }
							>
								{ manage.thread ? __( 'Remove from thread' ) : __( 'Remove from channel' ) }
							</Button>
						) : null;
						return (
							<li key={ key }>
								{ member.type === 'bot' && settings ? (
									<MemberRow { ...row }>
										<BotAnswers
											bot={ member }
											members={ members }
											local={ local }
											everywhere={ everywhere }
											inherits={ channel && member.policySource !== undefined }
											answers={ drafts[ member.id ]?.answers ?? effectiveAnswers( member.policy ) }
											unchanged={ ! drafts[ member.id ] }
											reset={ !! drafts[ member.id ]?.reset }
											onReset={ () =>
												settings.onDraft( member, {
													answers:
														drafts[ member.id ]?.answers ?? effectiveAnswers( member.policy ),
													reset: ! drafts[ member.id ]?.reset,
												} )
											}
											readOnly={ ! canUpdate }
											disabled={ settings.save.isPending }
											onChange={ ( answers, edit ) =>
												settings.onDraft( member, { answers, reset: false, ...edit } )
											}
											draftRule={
												drafts[ member.id ] &&
												( drafts[ member.id ].ruleText ?? ruleText( drafts[ member.id ].baseline ) )
											}
											editingRule={ drafts[ member.id ]?.editingRule }
										/>
										{ renderBotSettings?.( member ) }
										{ remove }
									</MemberRow>
								) : remove ? (
									<MemberRow { ...row }>{ remove }</MemberRow>
								) : (
									<span className={ clsx( styles.name, styles.person ) }>
										<MemberName member={ member } />
									</span>
								) }
							</li>
						);
					} ) }
				</ul>
			) }
			{ manage && (
				<Button
					ref={ addButton }
					variant="outline"
					className={ styles.addMembers }
					autoFocus={ focusAdd }
					onClick={ onAdd }
				>
					<PlusIcon data-icon="inline-start" />
					{ __( 'Add members' ) }
				</Button>
			) }
			{ manage && removing && (
				<ConfirmDialog
					open
					title={ sprintf(
						/* translators: %s: name of a person or bot. */
						__( 'Remove %s?' ),
						removing.name
					) }
					description={
						manage.thread
							? __( 'They’ll no longer see this thread.' )
							: __(
									'They’ll leave this channel, but stay in any thread they were added to directly.'
							  )
					}
					confirmLabel={ __( 'Remove' ) }
					returnFocus={ addButton }
					onConfirm={ () => manage.onRemove( removing ) }
					onClose={ () => setRemoving( undefined ) }
					onBackgroundError={ ( error ) =>
						toast.error( __( 'Couldn’t remove the member' ), {
							description: errorMessage( error ),
						} )
					}
				/>
			) }
			{ save?.error && (
				<Alert variant="destructive">
					<AlertTitle>{ saveFailure( save.error ).title }</AlertTitle>
					<AlertDescription>{ saveFailure( save.error ).description }</AlertDescription>
				</Alert>
			) }
			{ save && ( hasChanges || ( canUpdate && editing ) || channelReplies?.canUpdate ) && (
				<DialogFooter>
					<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
					<Button
						variant="accent"
						type="submit"
						loadingMode="replace"
						loading={ save.isPending }
						disabled={ ! hasChanges || ( canUpdate && missingRule ) }
					>
						{ __( 'Save' ) }
					</Button>
				</DialogFooter>
			) }
		</form>
	);
}

function MemberRow( {
	member,
	showBotAccess,
	open,
	autoFocus,
	onToggle,
	children,
}: {
	member: SiteMember;
	showBotAccess: boolean;
	open: boolean;
	autoFocus: boolean;
	onToggle: () => void;
	children: ReactNode;
} ) {
	return (
		<>
			<Button
				variant="ghost"
				highlightOnToggle={ false }
				className={ styles.memberRow }
				aria-expanded={ open }
				autoFocus={ autoFocus }
				onClick={ onToggle }
			>
				<span className={ styles.name }>
					<MemberName member={ member } />
				</span>
				<ChevronDownIcon className={ styles.chevron } />
			</Button>
			{ showBotAccess && member.type === 'bot' && member.canChat === false && (
				<p className={ styles.details }>
					{ __( "You can't talk to this bot yet. Ask a site admin for access." ) }
				</p>
			) }
			<CollapsiblePanel open={ open }>
				<div className={ styles.answers }>{ children }</div>
			</CollapsiblePanel>
		</>
	);
}
