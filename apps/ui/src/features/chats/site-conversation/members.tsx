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
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Spinner,
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsTrigger,
	Textarea,
	ToolbarButton,
} from '@studio/ds';
import { ChevronDownIcon, UsersIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useId, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { toast } from '@/data/app-messages';
import { useSiteMembers } from '@/data/queries/use-site-members';
import { AgentAvatar } from '@/lib/agent-avatar';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteBotPolicy, SiteMember, SiteMembers } from '@studio/providers';

type Bot = Extract< SiteMember, { type: 'bot' } >;
type Respond = NonNullable< SiteBotPolicy[ 'respond' ] >;
interface Answers {
	respond: Respond;
	criteria: string;
}

type Filter = 'all' | SiteMember[ 'type' ];

// The most Agents API stores.
const CRITERIA_MAX_LENGTH = 1000;

const respondOptions = (): { value: Respond; label: string }[] => [
	{ value: 'always', label: __( 'Answers everything' ) },
	{ value: 'mention', label: __( 'Answers when mentioned' ) },
	{ value: 'never', label: __( 'Never answers' ) },
];

const filterOptions = (): { value: Filter; label: string }[] => [
	{ value: 'all', label: __( 'All' ) },
	{ value: 'person', label: __( 'People' ) },
	{ value: 'bot', label: __( 'Bots' ) },
];

const currentAnswers = ( { policy }: Bot ): Answers => ( {
	respond: policy.respond ?? 'mention',
	criteria: policy.criteria ?? '',
} );

// What to store for a bot whose answers changed. Whatever isn't changed keeps being inherited.
function changedPolicy( bot: Bot, answers: Answers ): SiteBotPolicy | undefined {
	const current = currentAnswers( bot );
	const criteria = answers.criteria.trim();
	const changes: SiteBotPolicy = {
		...( answers.respond !== current.respond && { respond: answers.respond } ),
		...( criteria !== current.criteria.trim() && { criteria } ),
	};
	return Object.keys( changes ).length ? { ...bot.overrides, ...changes } : undefined;
}

export function SiteMembersButton( {
	site,
	conversationId,
}: {
	site: SiteDetails;
	conversationId: string;
} ) {
	const [ open, setOpen ] = useState( false );
	return (
		<>
			<ToolbarButton onClick={ () => setOpen( true ) }>
				<UsersIcon data-icon="inline-start" />
				{ __( 'Members' ) }
			</ToolbarButton>
			{ open && (
				<SiteMembersDialog
					site={ site }
					conversationId={ conversationId }
					onClose={ () => setOpen( false ) }
				/>
			) }
		</>
	);
}

function SiteMembersDialog( {
	site,
	conversationId,
	onClose,
}: {
	site: SiteDetails;
	conversationId: string;
	onClose: () => void;
} ) {
	const [ drafts, setDrafts ] = useState< Record< string, Answers > >( {} );
	const [ confirmingDiscard, setConfirmingDiscard ] = useState( false );
	const keepEditing = useRef< HTMLButtonElement >( null );
	const closed = useRef( false );
	const { members, save } = useSiteMembers( site, conversationId, {
		onSaveError: ( error ) => {
			if ( closed.current ) {
				toast.error( __( 'Couldn’t save changes' ), { description: error.message } );
			}
		},
	} );
	const close = () => {
		closed.current = true;
		onClose();
	};
	const hasUnsavedText =
		! save.isPending &&
		!! members.data?.members.some(
			( member ) =>
				member.type === 'bot' &&
				drafts[ member.id ] &&
				drafts[ member.id ].criteria.trim() !== currentAnswers( member ).criteria.trim()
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
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ __( 'Members' ) }</DialogTitle>
				</DialogHeader>
				{ members.data ? (
					<Members
						data={ members.data }
						drafts={ drafts }
						onDraft={ ( bot, answers ) =>
							setDrafts( ( current ) => ( { ...current, [ bot ]: answers } ) )
						}
						save={ save }
						onSaved={ close }
					/>
				) : members.error ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load members' ) }</AlertTitle>
						<AlertDescription>{ members.error.message }</AlertDescription>
					</Alert>
				) : (
					<p role="status" className={ styles.loading }>
						<Spinner />
						{ __( 'Connecting to your site…' ) }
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
	drafts,
	onDraft,
	save,
	onSaved,
}: {
	data: SiteMembers;
	drafts: Record< string, Answers >;
	onDraft: ( bot: string, answers: Answers ) => void;
	save: ReturnType< typeof useSiteMembers >[ 'save' ];
	onSaved: () => void;
} ) {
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
			return policy ? [ [ bot.id, policy ] ] : [];
		} )
	);
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( ! save.isPending ) save.mutate( changes, { onSuccess: onSaved } );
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
						{ member.type === 'person' ? (
							<span className={ clsx( styles.name, styles.person ) }>
								<AgentAvatar name={ member.name } icon={ member.avatar } />
								{ member.name }
							</span>
						) : (
							<BotMember
								bot={ member }
								open={ openBot === member.id }
								onToggle={ () => setOpenBot( openBot === member.id ? undefined : member.id ) }
								answers={ drafts[ member.id ] ?? currentAnswers( member ) }
								readOnly={ ! canUpdate }
								disabled={ save.isPending }
								onChange={ ( answers ) => onDraft( member.id, answers ) }
							/>
						) }
					</li>
				) ) }
			</ul>
			{ save.error && (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t save changes' ) }</AlertTitle>
					<AlertDescription>{ save.error.message }</AlertDescription>
				</Alert>
			) }
			{ canUpdate && ( editing || hasChanges ) && (
				<DialogFooter>
					<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
					<Button
						variant="accent"
						type="submit"
						loadingMode="replace"
						loading={ save.isPending }
						disabled={ ! hasChanges }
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

function BotAnswers( {
	bot,
	answers,
	readOnly,
	disabled,
	onChange,
}: {
	bot: Bot;
	answers: Answers;
	readOnly: boolean;
	disabled: boolean;
	onChange: ( answers: Answers ) => void;
} ) {
	const id = useId();
	const options = respondOptions();
	const { respond, criteria } = answers;
	if ( readOnly ) {
		return (
			<div className={ styles.bot }>
				<span className={ styles.details }>
					{ options.find( ( { value } ) => value === respond )!.label }
				</span>
				{ respond === 'always' && criteria && (
					<span className={ styles.details }>{ criteria }</span>
				) }
			</div>
		);
	}
	return (
		<FieldGroup>
			<Field>
				<Select
					items={ options }
					value={ respond }
					disabled={ disabled }
					onValueChange={ ( next ) => next && onChange( { ...answers, respond: next } ) }
				>
					<SelectTrigger
						fullWidth
						aria-label={ sprintf(
							/* translators: %s: bot name. */ __( 'When %s answers' ),
							bot.name
						) }
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{ options.map( ( { value, label } ) => (
							<SelectItem key={ value } value={ value }>
								{ label }
							</SelectItem>
						) ) }
					</SelectContent>
				</Select>
			</Field>
			{ respond === 'always' && (
				<Field>
					<FieldLabel htmlFor={ `${ id }-criteria` }>
						{ sprintf(
							/* translators: %s: bot name. */
							__( 'What should %s answer? (optional)' ),
							bot.name
						) }
					</FieldLabel>
					<Textarea
						id={ `${ id }-criteria` }
						value={ criteria }
						maxLength={ CRITERIA_MAX_LENGTH }
						disabled={ disabled }
						placeholder={ __( 'Questions about events or venues' ) }
						aria-describedby={ `${ id }-criteria-help` }
						onChange={ ( event ) => onChange( { ...answers, criteria: event.target.value } ) }
					/>
					<FieldDescription id={ `${ id }-criteria-help` }>
						{ __( 'Leave empty to answer every message.' ) }
					</FieldDescription>
				</Field>
			) }
		</FieldGroup>
	);
}
