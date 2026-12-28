import {
	Alert,
	AlertDescription,
	AlertDialog,
	AlertTitle,
	Badge,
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
import { ChevronDownIcon, UsersIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useRef, useState, type ComponentProps, type FormEvent, type RefObject } from 'react';
import { toast } from '@/data/app-messages';
import { AgentAvatar } from '@/lib/agent-avatar';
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
	if ( draft.reset ) return null;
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
	return Object.keys( changes ).length ? { ...bot.overrides, ...changes } : undefined;
}

export function MembersButton( {
	children,
}: {
	children: ( close: () => void ) => React.ReactNode;
} ) {
	const [ open, setOpen ] = useState( false );
	return (
		<>
			<ToolbarButton onClick={ () => setOpen( true ) }>
				<UsersIcon data-icon="inline-start" />
				{ __( 'Members' ) }
			</ToolbarButton>
			{ open && children( () => setOpen( false ) ) }
		</>
	);
}

type SaveMembers = ReturnType< typeof useMutation< void, Error, Changes > >;

export function MembersDialog( {
	members,
	onSave,
	onClose,
	returnFocus,
	local = false,
	loadingLabel = __( 'Loading members…' ),
}: {
	members: { data?: SiteMembers; error?: Error | null };
	onSave?: ( policies: Changes ) => Promise< void >;
	onClose: () => void;
	returnFocus?: RefObject< HTMLButtonElement | null >;
	local?: boolean;
	loadingLabel?: string;
} ) {
	const [ drafts, setDrafts ] = useState< Record< string, Draft > >( {} );
	const [ confirmingDiscard, setConfirmingDiscard ] = useState( false );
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
					<DialogTitle>{ __( 'Members' ) }</DialogTitle>
				</DialogHeader>
				{ members.data ? (
					<Members
						data={ members.data }
						local={ local }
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
	settings,
}: {
	data: SiteMembers;
	local: boolean;
	settings?: {
		drafts: Record< string, Draft >;
		onDraft: ( bot: Bot, edit: Omit< Draft, 'baseline' > ) => void;
		save: SaveMembers;
		onSaved: () => void;
	};
} ) {
	const { drafts = {}, save, onSaved } = settings ?? {};
	const [ filter, setFilter ] = useState< Filter >( 'all' );
	const [ openBot, setOpenBot ] = useState< string >();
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
	const editing = shown.some( ( { type, id } ) => type === 'bot' && id === openBot );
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
				{ shown.map( ( member ) => (
					<li key={ `${ member.type }:${ member.id }` }>
						{ member.type === 'person' || ! settings ? (
							<span className={ clsx( styles.name, styles.person ) }>
								<AgentAvatar name={ member.name } icon={ member.avatar } />
								{ member.name }
								{ member.type === 'bot' && <Badge size="xs">{ __( 'Bot' ) }</Badge> }
							</span>
						) : (
							<BotMember
								bot={ member }
								open={ openBot === member.id }
								onToggle={ () => setOpenBot( openBot === member.id ? undefined : member.id ) }
								members={ members }
								local={ local }
								answers={ drafts[ member.id ]?.answers ?? effectiveAnswers( member.policy ) }
								reset={ !! drafts[ member.id ]?.reset }
								onReset={ () =>
									settings.onDraft( member, {
										answers: drafts[ member.id ]?.answers ?? effectiveAnswers( member.policy ),
										reset: ! drafts[ member.id ]?.reset,
									} )
								}
								readOnly={ ! canUpdate }
								disabled={ settings.save.isPending }
								onChange={ ( answers, edit ) => settings.onDraft( member, { answers, ...edit } ) }
								draftRule={ drafts[ member.id ]?.ruleText }
								editingRule={ drafts[ member.id ]?.editingRule }
							/>
						) }
					</li>
				) ) }
			</ul>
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

function BotMember( {
	open,
	onToggle,
	...answers
}: ComponentProps< typeof BotAnswers > & { open: boolean; onToggle: () => void } ) {
	const { bot } = answers;
	return (
		<>
			<Button
				variant="ghost"
				highlightOnToggle={ false }
				className={ styles.botRow }
				aria-expanded={ open }
				onClick={ onToggle }
			>
				<span className={ styles.name }>
					<AgentAvatar name={ bot.name } icon={ bot.avatar } />
					{ bot.name }
				</span>
				<Badge size="xs">{ __( 'Bot' ) }</Badge>
				<ChevronDownIcon className={ styles.chevron } />
			</Button>
			<CollapsiblePanel open={ open }>
				<div className={ styles.answers }>
					<BotAnswers { ...answers } />
				</div>
			</CollapsiblePanel>
		</>
	);
}
