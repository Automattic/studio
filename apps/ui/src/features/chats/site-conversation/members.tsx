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
import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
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

type SaveMembers = ReturnType< typeof useMutation< void, Error, Changes > >;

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
	loadingLabel = __( 'Loading members…' ),
}: {
	members: { data?: SiteMembers; error?: Error | null };
	onSave?: ( policies: Changes ) => Promise< void >;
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
		mutationFn: onSave,
		onError: ( error ) => {
			if ( closed.current ) {
				toast.error( __( 'Couldn’t save changes' ), { description: error.message } );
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
				) : members.data ? (
					<Members
						data={ members.data }
						local={ local }
						channel={ !! channelName }
						everywhere={ everywhere }
						startAt={ adding === undefined ? member : undefined }
						showBotAccess={ showBotAccess }
						manage={ members.data.canUpdate ? manage : undefined }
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
						<AlertTitle>{ __( 'Couldn’t load members' ) }</AlertTitle>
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
	data: { members, canUpdate },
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
	data: SiteMembers;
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
	const { drafts = {}, save, onSaved } = settings ?? {};
	const [ filter, setFilter ] = useState< Filter >( 'all' );
	const [ openMember, setOpenMember ] = useState( startAt );
	const [ removing, setRemoving ] = useState< SiteMember >();
	const addButton = useRef< HTMLButtonElement >( null );
	const bots = members.filter( ( member ) => member.type === 'bot' );
	const hasBoth = bots.length > 0 && bots.length < members.length;
	const shown = members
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
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( canUpdate && save && ! save.isPending && ! missingRule && Object.keys( changes ).length )
			save.mutate( changes, { onSuccess: onSaved } );
	};
	const editing = shown.some(
		( { type, id } ) => type === 'bot' && memberKey( { type, id } ) === openMember
	);
	const hasChanges = Object.keys( changes ).length > 0;
	return (
		<form className={ styles.members } onSubmit={ submit }>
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
												answers: drafts[ member.id ]?.answers ?? effectiveAnswers( member.policy ),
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
					<AlertTitle>{ __( 'Couldn’t save changes' ) }</AlertTitle>
					<AlertDescription>{ save.error.message }</AlertDescription>
				</Alert>
			) }
			{ save && canUpdate && ( editing || hasChanges ) && (
				<DialogFooter>
					<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
					<Button
						variant="accent"
						type="submit"
						loadingMode="replace"
						loading={ save.isPending }
						disabled={ ! hasChanges || missingRule }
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
