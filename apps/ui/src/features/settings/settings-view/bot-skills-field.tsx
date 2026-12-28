import {
	Button,
	Checkbox,
	CollapsiblePanel,
	Field,
	FieldContent,
	FieldDescription,
	FieldError,
	FieldLabel,
	FieldTitle,
	Input,
	Textarea,
} from '@studio/ds';
import { ChevronDownIcon } from '@studio/ds/icons';
import builtInDescriptions from 'virtual:composer-skill-descriptions';
import { getSkillId, SKILL_NAME_MAX_LENGTH } from '@studio/common/lib/skill-draft';
import { useQueries, useQuery } from '@tanstack/react-query';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useId, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	GLOBAL_SKILLS_QUERY_KEY,
	SITE_AGENT_FILES_QUERY_KEY,
} from '@/data/queries/use-site-agent-files';
import styles from './style.module.css';
import type { BotSkill } from '@studio/common/sites/bot-skills';

type SkillEditor = { previous?: string; skill: BotSkill };

const studioSkills = Array.from( builtInDescriptions, ( [ name, description ] ) => ( {
	name,
	description,
} ) );

export function useBotSkillsField( {
	shared = [],
	own = [],
	sites,
	disabled,
}: {
	shared?: string[];
	own?: BotSkill[];
	sites: string[];
	disabled: boolean;
} ) {
	const id = useId();
	const [ open, setOpen ] = useState( false );
	const [ editor, setEditor ] = useState< SkillEditor >();
	const [ picked, setPicked ] = useState( shared );
	const [ original ] = useState( own );
	const [ skills, setSkills ] = useState( own );
	const count = new Set( [ ...picked, ...skills.map( ( { name } ) => name ) ] ).size;
	return {
		editingSkill: !! editor,
		sharedSkills: picked,
		ownSkillChanges: {
			save: skills.filter( ( skill ) => ! original.includes( skill ) ),
			remove: original
				.filter( ( skill ) => ! skills.some( ( { name } ) => name === skill.name ) )
				.map( ( { name } ) => name ),
		},
		field: (
			<>
				<Field orientation="horizontal">
					<FieldContent>
						<FieldTitle id={ `${ id }-label` }>{ __( 'Skills' ) }</FieldTitle>
					</FieldContent>
					<Button
						type="button"
						variant="outline"
						aria-expanded={ open }
						aria-controls={ open ? id : undefined }
						aria-labelledby={ `${ id }-label ${ id }-count` }
						disabled={ disabled }
						onClick={ () => setOpen( ! open ) }
					>
						<span id={ `${ id }-count` }>
							{ count ? sprintf( _n( '%d skill', '%d skills', count ), count ) : __( 'None' ) }
						</span>
						<ChevronDownIcon data-icon="inline-end" />
					</Button>
				</Field>
				<CollapsiblePanel open={ open }>
					{ open && (
						<SkillPicker
							id={ id }
							sites={ sites }
							picked={ picked }
							setPicked={ setPicked }
							skills={ skills }
							setSkills={ setSkills }
							editor={ editor }
							setEditor={ setEditor }
							disabled={ disabled }
						/>
					) }
				</CollapsiblePanel>
			</>
		),
	};
}

function SkillPicker( {
	id,
	sites,
	picked,
	setPicked,
	skills,
	setSkills,
	editor,
	setEditor,
	disabled,
}: {
	id: string;
	sites: string[];
	picked: string[];
	setPicked( picked: string[] ): void;
	skills: BotSkill[];
	setSkills( skills: BotSkill[] ): void;
	editor?: SkillEditor;
	setEditor( editor?: SkillEditor ): void;
	disabled: boolean;
} ) {
	const connector = useConnector();
	const [ search, setSearch ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const { data: global, isPending: loadingGlobal } = useQuery( {
		queryKey: GLOBAL_SKILLS_QUERY_KEY,
		queryFn: () => connector.getGlobalSkills(),
	} );
	const siteSkills = useQueries( {
		queries: sites.map( ( site ) => ( {
			queryKey: [ ...SITE_AGENT_FILES_QUERY_KEY, site, 'skills' ],
			queryFn: () => connector.getSiteAgentFiles( site, 'skills' ),
		} ) ),
	} );
	const userSkills = new Map< string, { name: string; description: string } >();
	for ( const skill of [
		...siteSkills.flatMap( ( { data } ) => data ?? [] ),
		...( global ?? [] ).filter( ( { source } ) => source === 'studio' ),
	] ) {
		if (
			skill.enabled &&
			skill.description &&
			! builtInDescriptions.has( skill.id ) &&
			! userSkills.has( skill.id )
		) {
			userSkills.set( skill.id, { name: skill.id, description: skill.description } );
		}
	}
	const unavailable =
		loadingGlobal || siteSkills.some( ( { isPending } ) => isPending )
			? []
			: picked
					.filter( ( name ) => ! builtInDescriptions.has( name ) && ! userSkills.has( name ) )
					.map( ( name ) => ( { name, description: __( 'Unavailable' ) } ) );
	const query = search.trim().toLocaleLowerCase();
	const groups = [
		{ label: __( 'WordPress Studio skills' ), items: studioSkills },
		{ label: __( 'Your skills' ), items: [ ...userSkills.values(), ...unavailable ] },
	].map( ( group ) => ( {
		...group,
		items: group.items.filter( ( { name, description } ) =>
			`${ name } ${ description }`.toLocaleLowerCase().includes( query )
		),
	} ) );
	const edit = ( skill?: BotSkill ) => {
		setError( '' );
		setEditor( {
			previous: skill?.name,
			skill: skill ?? { name: '', description: '', instructions: '' },
		} );
	};
	const update = ( key: keyof BotSkill, value: string ) => {
		if ( editor ) setEditor( { ...editor, skill: { ...editor.skill, [ key ]: value } } );
		setError( '' );
	};
	const apply = () => {
		if ( ! editor ) return;
		const name = getSkillId( editor.skill.name );
		const description = editor.skill.description.trim();
		const instructions = editor.skill.instructions.trim();
		if ( ! name || name.length > SKILL_NAME_MAX_LENGTH || ! description || ! instructions ) {
			setError( __( 'Enter a name, description, and instructions' ) );
			return;
		}
		if ( skills.some( ( skill ) => skill.name === name && skill.name !== editor.previous ) ) {
			setError( __( 'This bot already has a skill with that name' ) );
			return;
		}
		if (
			new TextEncoder().encode( description ).length > 1024 ||
			new TextEncoder().encode( instructions ).length > 65536
		) {
			setError( __( 'Shorten the description or instructions' ) );
			return;
		}
		setSkills( [
			...skills.filter( ( skill ) => skill.name !== editor.previous ),
			{ name, description, instructions },
		] );
		setEditor( undefined );
	};
	return (
		<Field id={ id } role="group" aria-labelledby={ `${ id }-label` }>
			<Input
				type="search"
				aria-label={ __( 'Search skills' ) }
				placeholder={ __( 'Search skills' ) }
				value={ search }
				onChange={ ( event ) => setSearch( event.target.value ) }
				onKeyDown={ ( event ) => event.key === 'Enter' && event.preventDefault() }
			/>
			<div className={ styles.botTools }>
				{ groups
					.filter( ( { items } ) => items.length )
					.map( ( { label, items } ) => (
						<div role="group" aria-label={ label } key={ label } className={ styles.botToolGroup }>
							<FieldDescription>{ label }</FieldDescription>
							{ items.map( ( { name, description } ) => (
								<Field key={ name } orientation="horizontal">
									<Checkbox
										id={ `${ id }-${ name }` }
										aria-describedby={ `${ id }-${ name }-description` }
										checked={ picked.includes( name ) }
										disabled={ disabled }
										onCheckedChange={ ( checked ) =>
											setPicked(
												checked ? [ ...picked, name ] : picked.filter( ( item ) => item !== name )
											)
										}
									/>
									<FieldContent>
										<FieldLabel htmlFor={ `${ id }-${ name }` }>{ name }</FieldLabel>
										<FieldDescription
											id={ `${ id }-${ name }-description` }
											className={ styles.botSkillDescription }
											title={ description }
										>
											{ description }
										</FieldDescription>
									</FieldContent>
								</Field>
							) ) }
						</div>
					) ) }
				{ groups.every( ( { items } ) => ! items.length ) && (
					<FieldDescription>{ __( 'No skills match' ) }</FieldDescription>
				) }
			</div>
			<Field role="group" aria-label={ __( 'This bot’s skills' ) }>
				<FieldDescription>{ __( 'This bot’s skills' ) }</FieldDescription>
				{ skills.map( ( skill ) => (
					<Field orientation="horizontal" key={ skill.name }>
						<FieldContent>
							<FieldTitle>{ skill.name }</FieldTitle>
							<FieldDescription
								className={ styles.botSkillDescription }
								title={ skill.description }
							>
								{ skill.description }
							</FieldDescription>
						</FieldContent>
						<Button
							variant="ghost"
							type="button"
							disabled={ disabled }
							aria-label={ sprintf( __( 'Edit %s' ), skill.name ) }
							onClick={ () => edit( skill ) }
						>
							{ __( 'Edit' ) }
						</Button>
						<Button
							variant="ghost"
							type="button"
							disabled={ disabled }
							aria-label={ sprintf( __( 'Remove %s' ), skill.name ) }
							onClick={ () => {
								setSkills( skills.filter( ( item ) => item !== skill ) );
								if ( editor?.previous === skill.name ) setEditor( undefined );
							} }
						>
							{ __( 'Remove' ) }
						</Button>
					</Field>
				) ) }
				{ editor ? (
					<Field
						onKeyDown={ ( event ) => {
							if ( event.key === 'Enter' && event.target instanceof HTMLInputElement ) {
								event.preventDefault();
								apply();
							}
						} }
					>
						<FieldLabel htmlFor={ `${ id }-skill-name` }>{ __( 'Skill name' ) }</FieldLabel>
						<Input
							id={ `${ id }-skill-name` }
							autoFocus
							value={ editor.skill.name }
							disabled={ disabled }
							onChange={ ( event ) => update( 'name', event.target.value ) }
						/>
						<FieldLabel htmlFor={ `${ id }-description` }>{ __( 'Description' ) }</FieldLabel>
						<Input
							id={ `${ id }-description` }
							value={ editor.skill.description }
							disabled={ disabled }
							onChange={ ( event ) => update( 'description', event.target.value ) }
						/>
						<FieldLabel htmlFor={ `${ id }-instructions` }>{ __( 'Instructions' ) }</FieldLabel>
						<Textarea
							id={ `${ id }-instructions` }
							rows={ 4 }
							value={ editor.skill.instructions }
							disabled={ disabled }
							onChange={ ( event ) => update( 'instructions', event.target.value ) }
						/>
						<FieldError>{ error }</FieldError>
						<div className={ styles.botSkillActions }>
							<Button type="button" variant="ghost" onClick={ () => setEditor( undefined ) }>
								{ __( 'Cancel' ) }
							</Button>
							<Button type="button" variant="outline" disabled={ disabled } onClick={ apply }>
								{ editor.previous ? __( 'Save skill' ) : __( 'Add skill' ) }
							</Button>
						</div>
					</Field>
				) : (
					<div>
						<Button type="button" variant="outline" disabled={ disabled } onClick={ () => edit() }>
							{ __( 'Add skill' ) }
						</Button>
					</div>
				) }
			</Field>
		</Field>
	);
}
