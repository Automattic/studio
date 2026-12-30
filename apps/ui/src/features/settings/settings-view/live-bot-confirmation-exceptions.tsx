import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	DialogFooter,
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	FieldTitle,
	Spinner,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useState, type RefObject } from 'react';
import { errorMessage } from '@/data/app-messages';
import { getSiteConfirmationOption } from '@/data/site-confirmations';
import { SettingsSelect } from './rows';
import styles from './style.module.css';
import type {
	SiteApprovalException,
	SiteApprovalMode,
	SiteApprovalTool,
	SiteMembers,
} from '@studio/providers';
import type { UseQueryResult } from '@tanstack/react-query';

const ANY = 'any';

export const getConfirmationOption = ( value: SiteApprovalMode, everyone: boolean ) => {
	const { label, icon: Icon } = getSiteConfirmationOption( value === 'approve' );
	return {
		value,
		label: everyone && value === 'approve' ? __( 'Approve for them' ) : label,
		icon: <Icon />,
		description:
			value === 'approve'
				? __( 'Only asks when the site always wants a person to check.' )
				: __( 'Shows each request in the chat first.' ),
	};
};

// Some tools only have a name such as `wiki_update_page`.
const toolLabel = ( { name, label }: SiteApprovalTool ) => {
	if ( label && label !== name && ! /^[a-z0-9]+(_[a-z0-9]+)+$/.test( label ) ) return label;
	const words = name.replace( /^.*__/, '' ).replace( /[_-]+/g, ' ' ).trim();
	return words.charAt( 0 ).toUpperCase() + words.slice( 1 );
};

function ExceptionSelect< T extends string >( {
	label,
	focusFirst = false,
	...select
}: {
	label: string;
	focusFirst?: boolean;
	value: T;
	options: { value: T; label: string }[];
	onChange: ( value: T ) => void;
} ) {
	const id = useId();
	useEffect( () => {
		if ( focusFirst ) document.getElementById( id )?.focus();
	}, [ focusFirst, id ] );
	return (
		<Field>
			<FieldLabel htmlFor={ id }>{ label }</FieldLabel>
			<SettingsSelect id={ id } { ...select } />
		</Field>
	);
}

type People = UseQueryResult< SiteMembers >;
type Tools = UseQueryResult< SiteApprovalTool[] >;

const byLabel = ( a: { label: string }, b: { label: string } ) => a.label.localeCompare( b.label );

const peopleOptions = ( roster: People ) =>
	( roster.data?.members ?? [] )
		.filter( ( { type } ) => type === 'person' )
		.map( ( { id, name } ) => ( { value: id, label: name } ) )
		.sort( byLabel );

const toolOptions = ( tools: Tools ) =>
	( tools.data ?? [] )
		.map( ( tool ) => ( { value: tool.name, label: toolLabel( tool ) } ) )
		.sort( byLabel );

function LoadingChoices() {
	return (
		<p role="status" className={ styles.botAccessLoading }>
			<Spinner />
			{ __( 'Loading people and changes…' ) }
		</p>
	);
}

/** The people and changes a bot's setting for everyone doesn't count for. */
export function LiveBotConfirmationExceptions( {
	exceptions,
	people,
	tools,
	disabled,
	addButton,
	focusAdd,
	onAdd,
	onRemove,
}: {
	exceptions: SiteApprovalException[];
	people: People;
	tools: Tools;
	disabled: boolean;
	addButton: RefObject< HTMLButtonElement | null >;
	focusAdd: boolean;
	onAdd: () => void;
	onRemove: ( exception: SiteApprovalException ) => void;
} ) {
	const id = useId();
	const persons = peopleOptions( people );
	const changes = toolOptions( tools );
	const nameOf = ( { person, tool }: SiteApprovalException ) => {
		const who =
			person &&
			( persons.find( ( { value } ) => value === person )?.label ?? __( 'Unknown person' ) );
		const what =
			tool &&
			( changes.find( ( { value } ) => value === tool )?.label ??
				toolLabel( { name: tool, label: '' } ) );
		return who && what
			? sprintf(
					/* translators: 1: a person’s name. 2: a kind of change, such as "Refund order". */
					__( '%1$s: %2$s' ),
					who,
					what
			  )
			: who || what || '';
	};
	return (
		<Field role="group" aria-labelledby={ id }>
			<FieldTitle id={ id }>{ __( 'Exceptions' ) }</FieldTitle>
			<FieldDescription>
				{ __( 'People or changes that work differently. Anyone who chose to be asked still is.' ) }
			</FieldDescription>
			{ exceptions.length > 0 && ( people.isPending || tools.isPending ) ? (
				<LoadingChoices />
			) : (
				exceptions.length > 0 && (
					<ul className={ styles.botAccessList }>
						{ exceptions.map( ( exception ) => (
							<li key={ `${ exception.person ?? '' }/${ exception.tool ?? '' }` }>
								<span className={ styles.botException }>
									<span>{ nameOf( exception ) }</span>
									<span className={ styles.botExceptionMode }>
										{ getConfirmationOption( exception.mode, true ).label }
									</span>
								</span>
								<Button
									disabled={ disabled }
									aria-label={ sprintf(
										/* translators: %s: a person, a kind of change, or both. */
										__( 'Remove %s' ),
										nameOf( exception )
									) }
									onClick={ () => {
										onRemove( exception );
										addButton.current?.focus();
									} }
								>
									{ __( 'Remove' ) }
								</Button>
							</li>
						) ) }
					</ul>
				)
			) }
			<div>
				<Button ref={ addButton } autoFocus={ focusAdd } disabled={ disabled } onClick={ onAdd }>
					{ __( 'Add exception' ) }
				</Button>
			</div>
		</Field>
	);
}

export function LiveBotConfirmationExceptionForm( {
	people,
	tools,
	onAdd,
	onCancel,
}: {
	people: People;
	tools: Tools;
	onAdd: ( exception: SiteApprovalException ) => void;
	onCancel: () => void;
} ) {
	const [ person, setPerson ] = useState( ANY );
	const [ tool, setTool ] = useState( ANY );
	const [ mode, setMode ] = useState< SiteApprovalMode >( 'ask' );
	const failed = people.error ?? tools.error;
	return (
		<form
			className={ styles.providerDialogForm }
			onSubmit={ ( event ) => {
				event.preventDefault();
				if ( person === ANY && tool === ANY ) return;
				onAdd( {
					...( person !== ANY && { person } ),
					...( tool !== ANY && { tool } ),
					mode,
				} );
			} }
		>
			<FieldGroup>
				<ExceptionSelect
					focusFirst
					label={ __( 'Person' ) }
					value={ person }
					options={ [ { value: ANY, label: __( 'Everyone' ) }, ...peopleOptions( people ) ] }
					onChange={ setPerson }
				/>
				<ExceptionSelect
					label={ __( 'Change' ) }
					value={ tool }
					options={ [ { value: ANY, label: __( 'Every change' ) }, ...toolOptions( tools ) ] }
					onChange={ setTool }
				/>
				<ExceptionSelect< SiteApprovalMode >
					label={ __( 'What happens' ) }
					value={ mode }
					options={ [
						getConfirmationOption( 'ask', true ),
						getConfirmationOption( 'approve', true ),
					] }
					onChange={ setMode }
				/>
			</FieldGroup>
			{ ( people.isPending || tools.isPending ) && <LoadingChoices /> }
			{ failed && (
				<Alert variant="destructive">
					<AlertTitle>
						{ people.error
							? __( 'Couldn’t load the site’s people' )
							: __( 'Couldn’t load what this bot can change' ) }
					</AlertTitle>
					<AlertDescription>{ errorMessage( failed ) }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<Button onClick={ onCancel }>{ __( 'Cancel' ) }</Button>
				<Button variant="accent" type="submit" disabled={ person === ANY && tool === ANY }>
					{ __( 'Add' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}
