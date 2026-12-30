import { Button, Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { isSameException } from '@/data/queries/use-site-approvals';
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

const ANY = '';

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
	...select
}: {
	label: string;
	value: T;
	options: { value: T; label: string }[];
	disabled: boolean;
	onChange: ( value: T ) => void;
} ) {
	const id = useId();
	return (
		<Field>
			<FieldLabel htmlFor={ id }>{ label }</FieldLabel>
			<SettingsSelect id={ id } { ...select } />
		</Field>
	);
}

/** The people and tools a bot's setting for everyone doesn't count for. */
export function LiveBotConfirmationExceptions( {
	exceptions,
	people: roster,
	tools,
	disabled,
	onChange,
}: {
	exceptions: SiteApprovalException[];
	people: UseQueryResult< SiteMembers >;
	tools: UseQueryResult< SiteApprovalTool[] >;
	disabled: boolean;
	onChange: ( exceptions: SiteApprovalException[] ) => void;
} ) {
	const [ draft, setDraft ] = useState< Required< SiteApprovalException > >();
	const addButton = useRef< HTMLButtonElement >( null );
	const byLabel = ( a: { label: string }, b: { label: string } ) =>
		a.label.localeCompare( b.label );
	const people = ( roster.data?.members ?? [] )
		.filter( ( { type } ) => type === 'person' )
		.map( ( { id, name } ) => ( { value: id, label: name } ) )
		.sort( byLabel );
	const changes = ( tools.data ?? [] )
		.map( ( tool ) => ( { value: tool.name, label: toolLabel( tool ) } ) )
		.sort( byLabel );
	const nameOf = ( { person, tool }: SiteApprovalException ) => {
		const who =
			person &&
			( people.find( ( { value } ) => value === person )?.label ?? __( 'Unknown person' ) );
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
	const close = () => {
		setDraft( undefined );
		requestAnimationFrame( () => addButton.current?.focus() );
	};
	return (
		<FieldSet>
			<FieldLegend variant="label">{ __( 'Exceptions' ) }</FieldLegend>
			<FieldDescription>
				{ __( 'People or changes that work differently. Someone who chose to be asked still is.' ) }
			</FieldDescription>
			{ exceptions.length > 0 && (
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
									onChange( exceptions.filter( ( other ) => other !== exception ) );
									addButton.current?.focus();
								} }
							>
								{ __( 'Remove' ) }
							</Button>
						</li>
					) ) }
				</ul>
			) }
			{ draft ? (
				<div
					role="group"
					aria-label={ __( 'New exception' ) }
					className={ styles.botExceptionForm }
				>
					<ExceptionSelect
						label={ __( 'Person' ) }
						value={ draft.person }
						options={ [ { value: ANY, label: __( 'Everyone' ) }, ...people ] }
						disabled={ disabled }
						onChange={ ( person ) => setDraft( { ...draft, person } ) }
					/>
					<ExceptionSelect
						label={ __( 'Change' ) }
						value={ draft.tool }
						options={ [ { value: ANY, label: __( 'Every change' ) }, ...changes ] }
						disabled={ disabled }
						onChange={ ( tool ) => setDraft( { ...draft, tool } ) }
					/>
					<ExceptionSelect< SiteApprovalMode >
						label={ __( 'What happens' ) }
						value={ draft.mode }
						options={ [
							getConfirmationOption( 'ask', true ),
							getConfirmationOption( 'approve', true ),
						] }
						disabled={ disabled }
						onChange={ ( mode ) => setDraft( { ...draft, mode } ) }
					/>
					{ ( roster.error || tools.error ) && (
						<FieldDescription role="status">
							{ roster.error
								? __( 'Couldn’t load the site’s people.' )
								: __( 'Couldn’t load what this bot can change.' ) }
						</FieldDescription>
					) }
					<div className={ styles.botExceptionActions }>
						<Button disabled={ disabled } onClick={ close }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							disabled={ disabled || ( ! draft.person && ! draft.tool ) }
							onClick={ () => {
								const added = {
									...( draft.person && { person: draft.person } ),
									...( draft.tool && { tool: draft.tool } ),
									mode: draft.mode,
								};
								onChange( [
									...exceptions.filter( ( other ) => ! isSameException( other, added ) ),
									added,
								] );
								close();
							} }
						>
							{ __( 'Add' ) }
						</Button>
					</div>
				</div>
			) : (
				<div>
					<Button
						ref={ addButton }
						disabled={ disabled }
						onClick={ () => setDraft( { person: ANY, tool: ANY, mode: 'ask' } ) }
					>
						{ __( 'Add exception' ) }
					</Button>
				</div>
			) }
		</FieldSet>
	);
}
