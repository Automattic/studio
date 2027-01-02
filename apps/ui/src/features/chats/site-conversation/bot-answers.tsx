import {
	Button,
	Checkbox,
	CollapsiblePanel,
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	FieldTitle,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Textarea,
} from '@studio/ds';
import { ChevronDownIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useState } from 'react';
import styles from './style.module.css';
import type { SiteBotPolicy, SiteMember } from '@studio/providers';

type Bot = Extract< SiteMember, { type: 'bot' } >;
type Preset = 'fallback' | 'always' | 'rule' | 'mention' | 'never';
type Option = { value: string; label: string };

// Only WordPress Studio in a local channel has this setup, until another is saved.
const fallbackPreset = () => ( {
	value: 'fallback',
	label: __( 'When no other bot does' ),
} );

export const botAnswerPresets = () =>
	[
		{ value: 'mention', label: __( 'When mentioned' ) },
		{ value: 'always', label: __( 'Every message' ) },
		{ value: 'rule', label: __( 'When it fits a rule' ) },
		{ value: 'never', label: __( 'Never' ) },
	] satisfies { value: Preset; label: string }[];

export function effectiveAnswers( policy: SiteBotPolicy ): SiteBotPolicy {
	const {
		respond = 'mention',
		criteria = '',
		start = respond === 'always' ? 'message' : 'mention',
		continue: following = criteria === '' ? 'eligible' : 'judge',
		join = 'mention',
		other = 'ignore',
		agents = 'mention',
		who = 'everyone',
		...rest
	} = policy;
	return { ...rest, respond, criteria, start, continue: following, join, other, agents, who };
}

/** The named choice these answers match. */
export function presetFor( answers: SiteBotPolicy ): Preset | 'custom' {
	const { respond, start, continue: following, criteria } = answers;
	if ( respond === 'never' || respond === 'fallback' ) return respond;
	if ( respond === 'always' && start === 'message' ) {
		if ( following === 'judge' && typeof criteria === 'string' && criteria.trim() ) return 'rule';
		if ( following === 'eligible' && criteria === '' ) return 'always';
	}
	if (
		respond === 'mention' &&
		start === 'mention' &&
		// Until it's changed, a bot needs a mention in every message.
		( following === 'addressed' || following === 'eligible' ) &&
		criteria === ''
	) {
		return 'mention';
	}
	return 'custom';
}

export function isRuleDraft( answers: SiteBotPolicy ) {
	return (
		answers.respond === 'always' &&
		answers.start === 'message' &&
		answers.continue === 'judge' &&
		typeof answers.criteria === 'string' &&
		! answers.criteria.trim()
	);
}

function choosePreset( preset: Preset, answers: SiteBotPolicy, addressed: boolean ): SiteBotPolicy {
	return {
		...answers,
		respond: preset === 'rule' ? 'always' : preset,
		start: preset === 'mention' || preset === 'fallback' ? 'mention' : 'message',
		continue:
			preset === 'rule' ? 'judge' : preset === 'mention' && addressed ? 'addressed' : 'eligible',
		criteria: preset === 'rule' && typeof answers.criteria === 'string' ? answers.criteria : '',
	};
}

function optionsFor( local: boolean, addressed: boolean ) {
	return [
		{
			field: 'respond',
			label: __( 'Which messages it can answer' ),
			options: [
				{ value: 'always', label: __( 'Any message' ) },
				{
					value: 'mention',
					label: local ? __( 'Only mentions' ) : __( 'Only mentions and commands' ),
				},
				{ value: 'never', label: __( 'None' ) },
			],
		},
		{
			field: 'start',
			label: __( 'First message in the chat' ),
			options: [
				{ value: 'message', label: __( 'Answer without a mention' ) },
				{
					value: 'mention',
					label: local ? __( 'Answer when mentioned' ) : __( 'Answer a mention or command' ),
				},
				...( ! local ? [ { value: 'command', label: __( 'Answer commands only' ) } ] : [] ),
			],
		},
		{
			field: 'continue',
			label: __( 'Later messages in the chat' ),
			options: [
				...( addressed
					? [ { value: 'addressed', label: __( 'Keep answering after a mention' ) } ]
					: [] ),
				{ value: 'eligible', label: __( 'Answer any of them' ) },
				{ value: 'starter', label: __( 'Answer whoever started the chat' ) },
				{ value: 'participants', label: __( 'Answer people or bots who already spoke' ) },
				{
					value: 'mention',
					label: local ? __( 'Answer when mentioned' ) : __( 'Answer a mention or command' ),
				},
				{ value: 'judge', label: __( 'Let the bot decide' ) },
			],
		},
		{
			field: 'join',
			label: __( 'When it would skip a later message' ),
			options: [
				{ value: 'message', label: __( 'Answer anyway' ) },
				{
					value: 'mention',
					label: local ? __( 'Answer when mentioned' ) : __( 'Answer a mention or command' ),
				},
				{ value: 'never', label: __( 'Skip it' ) },
			],
		},
		...( ! local
			? [
					{
						field: 'other',
						label: __( 'Messages it doesn’t answer' ),
						options: [
							{ value: 'ignore', label: __( 'Ignore them' ) },
							{ value: 'context', label: __( 'Read them for context' ) },
						],
					},
			  ]
			: [] ),
		{
			field: 'agents',
			label: __( 'Messages from other bots' ),
			options: [
				{ value: 'mention', label: __( 'Only if they mention this bot' ) },
				{ value: 'message', label: __( 'Treat like other messages' ) },
				{ value: 'never', label: __( 'Never answer them' ) },
			],
		},
	];
}

function AnswerChoice( {
	label,
	value,
	options,
	onChange,
	readOnly,
	disabled,
	showLabel = true,
	description,
}: {
	label: string;
	value: unknown;
	options: Option[];
	onChange: ( value: string ) => void;
	readOnly: boolean;
	disabled: boolean;
	showLabel?: boolean;
	description?: string;
} ) {
	const id = useId();
	const selected = options.find( ( option ) => option.value === value );
	const items = selected ? options : [ ...options, { value: 'custom', label: __( 'Custom' ) } ];
	if ( readOnly ) {
		return (
			<div className={ styles.bot }>
				{ showLabel && <span>{ label }</span> }
				<span className={ styles.details }>{ selected?.label ?? __( 'Custom' ) }</span>
				{ description && <span className={ styles.details }>{ description }</span> }
			</div>
		);
	}
	return (
		<Field>
			{ showLabel && <FieldLabel htmlFor={ id }>{ label }</FieldLabel> }
			<Select
				items={ items }
				value={ selected?.value ?? 'custom' }
				disabled={ disabled }
				onValueChange={ ( next ) => {
					if ( next && next !== 'custom' ) onChange( next );
				} }
			>
				<SelectTrigger
					id={ id }
					fullWidth
					aria-label={ showLabel ? undefined : label }
					aria-describedby={ description ? `${ id }-help` : undefined }
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{ items.map( ( item ) => (
						<SelectItem
							key={ item.value }
							value={ item.value }
							disabled={ item.value === 'custom' }
						>
							{ item.label }
						</SelectItem>
					) ) }
				</SelectContent>
			</Select>
			{ description && <FieldDescription id={ `${ id }-help` }>{ description }</FieldDescription> }
		</Field>
	);
}

function AnswerAudience( {
	members,
	bot,
	local,
	value,
	onChange,
	readOnly,
	disabled,
}: {
	members: SiteMember[];
	bot: Bot;
	local: boolean;
	value: unknown;
	onChange: ( value: unknown ) => void;
	readOnly: boolean;
	disabled: boolean;
} ) {
	const id = useId();
	const [ expanded, setExpanded ] = useState( false );
	const label = __( 'Who it answers' );
	const choices = [
		...( local
			? // The local home posts all human messages as its administrator, not the app user.
			  [ { value: 'role:administrator', label: __( 'You' ) } ]
			: [
					{ value: 'owner', label: __( 'Chat owner' ) },
					{ value: 'role:administrator', label: __( 'Administrators' ) },
					{ value: 'role:editor', label: __( 'Editors' ) },
					{ value: 'role:author', label: __( 'Authors' ) },
					{ value: 'role:contributor', label: __( 'Contributors' ) },
					{ value: 'role:subscriber', label: __( 'Subscribers' ) },
			  ] ),
		...members.flatMap( ( member ) =>
			( member.type === 'bot' && member.id === bot.id ) || ( local && member.type === 'person' )
				? []
				: [
						{
							value: `${ member.type === 'bot' ? 'agent' : 'user' }:${ member.id }`,
							label: member.name,
						},
				  ]
		),
	];
	const selected: unknown[] = Array.isArray( value ) ? value : [];
	const nameFor = ( entry: unknown ) =>
		choices.find( ( option ) => option.value === entry )?.label ??
		( typeof entry === 'string' && entry.includes( ':' )
			? entry.slice( entry.indexOf( ':' ) + 1 )
			: __( 'Custom' ) );
	const everyone = value === 'everyone';
	const summary = everyone
		? __( 'Everyone' )
		: selected.map( nameFor ).join( ', ' ) || __( 'Custom' );
	if ( readOnly )
		return (
			<div className={ styles.bot }>
				<span>{ label }</span>
				<span className={ styles.details }>{ summary }</span>
			</div>
		);
	return (
		<Field>
			<FieldTitle id={ `${ id }-label` }>{ label }</FieldTitle>
			<Button
				variant="outline"
				className={ styles.audience }
				aria-labelledby={ `${ id }-label ${ id }-value` }
				aria-expanded={ expanded }
				aria-controls={ id }
				disabled={ disabled }
				onClick={ () => setExpanded( ! expanded ) }
			>
				<span id={ `${ id }-value` } className={ styles.audienceSummary }>
					{ summary }
				</span>
				<ChevronDownIcon data-icon="inline-end" />
			</Button>
			<CollapsiblePanel id={ id } open={ expanded }>
				<div className={ styles.audienceChoices } role="group" aria-labelledby={ `${ id }-label` }>
					<label>
						<Checkbox
							checked={ everyone }
							disabled={ disabled || everyone }
							onCheckedChange={ () => onChange( 'everyone' ) }
						/>
						{ __( 'Everyone' ) }
					</label>
					{ choices.map( ( choice ) => (
						<label key={ choice.value }>
							<Checkbox
								checked={ selected.includes( choice.value ) }
								disabled={ disabled }
								onCheckedChange={ ( checked ) => {
									const next = checked
										? [ ...selected, choice.value ]
										: selected.filter( ( entry ) => entry !== choice.value );
									onChange( next.length ? next : 'everyone' );
								} }
							/>
							{ choice.label }
						</label>
					) ) }
					{ selected.some(
						( entry ) => ! choices.some( ( option ) => option.value === entry )
					) && (
						<p className={ styles.details }>
							{ __( 'Other selections are kept when you pick from this list.' ) }
						</p>
					) }
				</div>
			</CollapsiblePanel>
		</Field>
	);
}

export function BotAnswers( {
	bot,
	members,
	answers,
	local,
	readOnly,
	disabled,
	reset,
	inherits = false,
	unchanged = false,
	everywhere = false,
	draftRule,
	editingRule,
	onReset,
	onChange,
}: {
	bot: Bot;
	members: SiteMember[];
	answers: SiteBotPolicy;
	local: boolean;
	readOnly: boolean;
	disabled: boolean;
	reset: boolean;
	inherits?: boolean;
	unchanged?: boolean;
	everywhere?: boolean;
	onReset: () => void;
	draftRule?: string;
	editingRule?: boolean;
	onChange: (
		answers: SiteBotPolicy,
		edit?: { ruleText?: string; editingRule?: boolean; preset?: boolean }
	) => void;
} ) {
	const id = useId();
	const [ more, setMore ] = useState( false );
	const addressed = everywhere || bot.policySource !== undefined;
	const preset = editingRule && isRuleDraft( answers ) ? 'rule' : presetFor( answers );
	const same =
		reset ||
		( inherits &&
			unchanged &&
			! Object.keys( bot.overrides ).length &&
			! Object.values( bot.policySource ?? {} ).includes( 'channel' ) );
	const rule = typeof answers.criteria === 'string' ? answers.criteria : '';
	const flags = { readOnly, disabled };
	const canFallBack = bot.policy.respond === 'fallback';
	const description = reset
		? undefined
		: same
		? sprintf(
				/* translators: %s: when the bot answers, such as “When mentioned”. */
				__( 'Everywhere: %s' ),
				[ fallbackPreset(), ...botAnswerPresets() ].find( ( { value } ) => value === preset )
					?.label ?? __( 'Custom' )
		  )
		: preset !== 'mention' || ! addressed
		? undefined
		: answers.continue === 'addressed'
		? __(
				'After you mention a bot, it keeps answering your replies until you mention someone else.'
		  )
		: __( 'Every message needs a mention.' );
	return (
		<FieldGroup>
			{ ( ! reset || inherits ) && (
				<AnswerChoice
					label={ sprintf( /* translators: %s: bot name. */ __( 'When %s answers' ), bot.name ) }
					value={ inherits && same ? 'inherit' : preset }
					options={ [
						...( inherits ? [ { value: 'inherit', label: __( 'Same as everywhere' ) } ] : [] ),
						...( canFallBack ? [ fallbackPreset() ] : [] ),
						...botAnswerPresets(),
					] }
					showLabel={ false }
					description={ description }
					{ ...flags }
					onChange={ ( next ) => {
						if ( next === 'inherit' ) return onReset();
						onChange(
							choosePreset(
								next as Preset,
								next === 'rule' && draftRule !== undefined
									? { ...answers, criteria: draftRule }
									: answers,
								addressed
							),
							{ editingRule: next === 'rule', preset: true }
						);
					} }
				/>
			) }
			{ ! reset && (
				<>
					{ ! same &&
						! readOnly &&
						preset === 'mention' &&
						addressed &&
						answers.continue !== 'addressed' && (
							<div>
								<Button
									disabled={ disabled }
									onClick={ () =>
										onChange( choosePreset( 'mention', answers, true ), { preset: true } )
									}
								>
									{ __( 'Answer replies too' ) }
								</Button>
							</div>
						) }
					{ ! same &&
						preset === 'rule' &&
						( readOnly ? (
							<span className={ styles.details }>{ rule }</span>
						) : (
							<Field>
								<FieldLabel htmlFor={ `${ id }-rule` }>
									{ sprintf(
										/* translators: %s: bot name. */ __( 'What should %s answer?' ),
										bot.name
									) }
								</FieldLabel>
								<Textarea
									id={ `${ id }-rule` }
									value={ rule }
									maxLength={ 1000 }
									required
									disabled={ disabled }
									placeholder={ __( 'Questions about events or venues' ) }
									aria-describedby={ `${ id }-help` }
									onChange={ ( event ) =>
										onChange(
											{ ...answers, criteria: event.target.value },
											{ ruleText: event.target.value, editingRule: true }
										)
									}
								/>
								<FieldDescription id={ `${ id }-help` }>
									{ __(
										'The bot skips this check when it’s mentioned or when the chat is just between you and the bot.'
									) }
								</FieldDescription>
							</Field>
						) ) }
					<Button
						variant="ghost"
						className={ styles.moreOptions }
						aria-expanded={ more }
						aria-controls={ id }
						onClick={ () => setMore( ! more ) }
					>
						{ __( 'Advanced' ) }
						<ChevronDownIcon className={ styles.chevron } />
					</Button>
					<CollapsiblePanel id={ id } open={ more }>
						<FieldGroup>
							{ preset !== 'rule' && rule && (
								<div className={ styles.bot }>
									<span>{ __( 'Rule for deciding whether to answer' ) }</span>
									<span className={ styles.details }>{ rule }</span>
								</div>
							) }
							<AnswerAudience
								members={ members }
								bot={ bot }
								local={ local }
								value={ answers.who }
								{ ...flags }
								onChange={ ( who ) => onChange( { ...answers, who } ) }
							/>
							{ optionsFor( local, addressed ).map( ( { field, label, options } ) => (
								<AnswerChoice
									key={ field }
									label={ label }
									value={ answers[ field ] }
									options={
										canFallBack && field === 'respond' ? [ fallbackPreset(), ...options ] : options
									}
									{ ...flags }
									onChange={ ( value ) =>
										onChange(
											{ ...answers, [ field ]: value },
											field === 'continue' || field === 'start' || field === 'respond'
												? { editingRule: false }
												: undefined
										)
									}
								/>
							) ) }
						</FieldGroup>
					</CollapsiblePanel>
				</>
			) }
			{ ! inherits && ! readOnly && Object.keys( bot.overrides ).length > 0 && (
				<div>
					{ reset && (
						<p className={ styles.details }>
							{ __( 'This bot will follow the default settings.' ) }
						</p>
					) }
					<Button variant="outline" disabled={ disabled } onClick={ onReset }>
						{ reset ? __( 'Undo' ) : __( 'Use default' ) }
					</Button>
				</div>
			) }
		</FieldGroup>
	);
}
