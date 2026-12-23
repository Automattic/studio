import {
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
	FieldGroup,
	FieldLabel,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Spinner,
	Textarea,
} from '@studio/ds';
import { UsersIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useState, type FormEvent } from 'react';
import { useSiteMembers } from '@/data/queries/use-site-members';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteBotPolicy, SiteMember, SiteMembers } from '@studio/providers';

type Bot = Extract< SiteMember, { type: 'bot' } >;
type Respond = NonNullable< SiteBotPolicy[ 'respond' ] >;
interface Answers {
	respond: Respond;
	criteria: string;
}

// The most Agents API stores.
const CRITERIA_MAX_LENGTH = 1000;

const respondOptions = (): { value: Respond; label: string }[] => [
	{ value: 'always', label: __( 'Answers everything' ) },
	{ value: 'mention', label: __( 'Answers when mentioned' ) },
	{ value: 'never', label: __( 'Never answers' ) },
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
			<Button variant="ghost" onClick={ () => setOpen( true ) }>
				<UsersIcon data-icon="inline-start" />
				{ __( 'People and bots' ) }
			</Button>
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
	const { members, save } = useSiteMembers( site, conversationId );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ __( 'People and bots' ) }</DialogTitle>
					<DialogDescription>
						{ members.data?.canUpdate
							? __( 'Choose when each bot answers in this conversation.' )
							: __( 'Who is in this conversation, and when each bot answers.' ) }
					</DialogDescription>
				</DialogHeader>
				{ members.data ? (
					<Members data={ members.data } save={ save } onSaved={ onClose } />
				) : members.error ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load people and bots' ) }</AlertTitle>
						<AlertDescription>{ members.error.message }</AlertDescription>
					</Alert>
				) : (
					<p role="status" className={ styles.loading }>
						<Spinner />
						{ __( 'Connecting to your site…' ) }
					</p>
				) }
			</DialogContent>
		</Dialog>
	);
}

function Members( {
	data: { members, canUpdate },
	save,
	onSaved,
}: {
	data: SiteMembers;
	save: ReturnType< typeof useSiteMembers >[ 'save' ];
	onSaved: () => void;
} ) {
	const id = useId();
	const [ drafts, setDrafts ] = useState< Record< string, Answers > >( {} );
	const people = members.filter( ( member ) => member.type === 'person' );
	const bots = members.filter( ( member ) => member.type === 'bot' );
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
	return (
		<form className={ styles.members } onSubmit={ submit }>
			{ people.length > 0 && (
				<section aria-labelledby={ `${ id }-people` }>
					<h3 id={ `${ id }-people` }>{ __( 'People' ) }</h3>
					<ul>
						{ people.map( ( person ) => (
							<li key={ person.id }>{ person.name }</li>
						) ) }
					</ul>
				</section>
			) }
			{ bots.length > 0 && (
				<section aria-labelledby={ `${ id }-bots` }>
					<h3 id={ `${ id }-bots` }>{ __( 'Bots' ) }</h3>
					<FieldGroup>
						{ bots.map( ( bot ) => (
							<BotAnswers
								key={ bot.id }
								bot={ bot }
								answers={ drafts[ bot.id ] ?? currentAnswers( bot ) }
								readOnly={ ! canUpdate }
								disabled={ save.isPending }
								onChange={ ( answers ) =>
									setDrafts( ( current ) => ( { ...current, [ bot.id ]: answers } ) )
								}
							/>
						) ) }
					</FieldGroup>
				</section>
			) }
			{ save.error && (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t save changes' ) }</AlertTitle>
					<AlertDescription>{ save.error.message }</AlertDescription>
				</Alert>
			) }
			{ canUpdate && bots.length > 0 && (
				<DialogFooter>
					<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
					<Button
						variant="accent"
						type="submit"
						loadingMode="replace"
						loading={ save.isPending }
						disabled={ ! Object.keys( changes ).length }
					>
						{ __( 'Save' ) }
					</Button>
				</DialogFooter>
			) }
		</form>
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
				<span>{ bot.name }</span>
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
		<>
			<Field>
				<FieldLabel>{ bot.name }</FieldLabel>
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
		</>
	);
}
