import {
	Button,
	Checkbox,
	DialogBackButton,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldContent,
	FieldDescription,
	FieldError,
	FieldLabel,
	FieldTitle,
	Input,
	Textarea,
} from '@studio/ds';
import { ChevronRightIcon } from '@studio/ds/icons';
import builtInDescriptions from 'virtual:composer-skill-descriptions';
import { getSkillId, SKILL_NAME_MAX_LENGTH } from '@studio/common/lib/skill-draft';
import { useQueries, useQuery } from '@tanstack/react-query';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	GLOBAL_SKILLS_QUERY_KEY,
	SITE_AGENT_FILES_QUERY_KEY,
} from '@/data/queries/use-site-agent-files';
import styles from './style.module.css';
import type { BotSkill } from '@studio/common/sites/bot-skills';
import type { SiteBotDetails } from '@studio/providers';

const studioSkills = Array.from( builtInDescriptions, ( [ name, description ] ) => ( {
	name,
	description,
} ) );

type SharedSiteSkills = NonNullable< SiteBotDetails[ 'shared' ] >;

type SkillEditor = { previous?: string; skill: BotSkill };

export function useBotSkillsField( {
	isStudio = false,
	shared = isStudio ? undefined : [],
	own = [],
	sharedSiteSkills,
	sites,
	disabled,
}: {
	// WordPress Studio's own agent always has the built-in skills, and all the user's until some
	// are picked.
	isStudio?: boolean;
	shared?: string[];
	own?: BotSkill[];
	sharedSiteSkills?: SharedSiteSkills;
	sites: string[];
	disabled: boolean;
} ) {
	const id = useId();
	const [ open, setOpen ] = useState( false );
	const row = useRef< HTMLButtonElement >( null );
	const wasOpen = useRef( false );
	const [ editor, setEditor ] = useState< SkillEditor >();
	const [ picked, setPicked ] = useState( shared );
	const [ original ] = useState( own );
	const [ skills, setSkills ] = useState( own );
	const count = new Set( [ ...( picked ?? [] ), ...skills.map( ( { name } ) => name ) ] ).size;
	// The row isn't there while the picker is.
	useEffect( () => {
		if ( wasOpen.current && ! open ) row.current?.focus();
		wasOpen.current = open;
	}, [ open ] );
	return {
		/** Goes back one step, while the picker has the dialog to itself. */
		leaveSkills: open ? () => ( editor ? setEditor( undefined ) : setOpen( false ) ) : undefined,
		sharedSkills: picked,
		ownSkillChanges: {
			save: skills.filter( ( skill ) => ! original.includes( skill ) ),
			remove: original
				.filter( ( skill ) => ! skills.some( ( { name } ) => name === skill.name ) )
				.map( ( { name } ) => name ),
		},
		field: (
			<Field orientation="horizontal">
				<FieldContent>
					<FieldTitle id={ `${ id }-label` }>{ __( 'Skills' ) }</FieldTitle>
				</FieldContent>
				<Button
					type="button"
					variant="outline"
					ref={ row }
					aria-labelledby={ `${ id }-label ${ id }-count` }
					disabled={ disabled }
					onClick={ () => setOpen( true ) }
				>
					<span id={ `${ id }-count` }>
						{ ! picked
							? __( 'All' )
							: count
							? sprintf( _n( '%d skill', '%d skills', count ), count )
							: __( 'None' ) }
					</span>
					<ChevronRightIcon data-icon="inline-end" />
				</Button>
			</Field>
		),
		picker: open && (
			<SkillPicker
				id={ id }
				isStudio={ isStudio }
				sharedSiteSkills={ sharedSiteSkills }
				sites={ sites }
				picked={ picked }
				setPicked={ setPicked }
				skills={ skills }
				setSkills={ setSkills }
				editor={ editor }
				setEditor={ setEditor }
				onDone={ () => setOpen( false ) }
			/>
		),
	};
}

function SkillPicker( {
	id,
	isStudio,
	sharedSiteSkills,
	sites,
	picked: chosen,
	setPicked,
	skills,
	setSkills,
	editor,
	setEditor,
	onDone,
}: {
	id: string;
	isStudio: boolean;
	sharedSiteSkills?: SharedSiteSkills;
	sites: string[];
	picked?: string[];
	setPicked( picked: string[] ): void;
	skills: BotSkill[];
	setSkills( skills: BotSkill[] ): void;
	editor?: SkillEditor;
	setEditor( editor?: SkillEditor ): void;
	onDone(): void;
} ) {
	const connector = useConnector();
	const [ search, setSearch ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const { data: global, isPending: loadingGlobal } = useQuery( {
		queryKey: GLOBAL_SKILLS_QUERY_KEY,
		queryFn: () => connector.getGlobalSkills(),
		enabled: ! sharedSiteSkills,
	} );
	const siteSkills = useQueries( {
		queries: ( sharedSiteSkills ? [] : sites ).map( ( site ) => ( {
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
	const picked = chosen ?? [ ...userSkills.keys() ];
	const unavailable =
		loadingGlobal || siteSkills.some( ( { isPending } ) => isPending )
			? []
			: picked
					.filter( ( name ) => ! builtInDescriptions.has( name ) && ! userSkills.has( name ) )
					.map( ( name ) => ( { name, description: __( 'Unavailable' ) } ) );
	const query = search.trim().toLocaleLowerCase();
	const groups = (
		sharedSiteSkills
			? [
					{
						label: __( 'The site’s skills' ),
						items: sharedSiteSkills.flatMap( ( { name, description, available } ) =>
							available
								? [ { name, description } ]
								: picked.includes( name )
								? [ { name, description: __( 'Unavailable' ) } ]
								: []
						),
					},
			  ]
			: [
					{ label: __( 'Your skills' ), items: [ ...userSkills.values(), ...unavailable ] },
					{ label: __( 'WordPress Studio’s skills' ), items: isStudio ? [] : studioSkills },
			  ]
	).map( ( group ) => ( {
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
	if ( editor ) {
		return (
			<>
				<DialogHeader>
					<div className={ styles.botSkillsTitle }>
						<DialogBackButton onClick={ () => setEditor( undefined ) } />
						<DialogTitle>{ editor.previous ? __( 'Edit skill' ) : __( 'Add skill' ) }</DialogTitle>
					</div>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						apply();
					} }
				>
					<Field>
						<FieldLabel htmlFor={ `${ id }-skill-name` }>{ __( 'Skill name' ) }</FieldLabel>
						<Input
							id={ `${ id }-skill-name` }
							autoFocus
							value={ editor.skill.name }
							onChange={ ( event ) => update( 'name', event.target.value ) }
						/>
					</Field>
					<Field>
						<FieldLabel htmlFor={ `${ id }-description` }>{ __( 'Description' ) }</FieldLabel>
						<Input
							id={ `${ id }-description` }
							value={ editor.skill.description }
							onChange={ ( event ) => update( 'description', event.target.value ) }
						/>
					</Field>
					<Field>
						<FieldLabel htmlFor={ `${ id }-instructions` }>{ __( 'Instructions' ) }</FieldLabel>
						<Textarea
							id={ `${ id }-instructions` }
							rows={ 4 }
							value={ editor.skill.instructions }
							onChange={ ( event ) => update( 'instructions', event.target.value ) }
						/>
					</Field>
					<FieldError>{ error }</FieldError>
					<DialogFooter>
						<Button type="button" onClick={ () => setEditor( undefined ) }>
							{ __( 'Cancel' ) }
						</Button>
						<Button type="submit" variant="accent">
							{ editor.previous ? __( 'Save skill' ) : __( 'Add skill' ) }
						</Button>
					</DialogFooter>
				</form>
			</>
		);
	}
	return (
		<>
			<DialogHeader>
				<div className={ styles.botSkillsTitle }>
					<DialogBackButton onClick={ onDone } />
					<DialogTitle>{ __( 'Skills' ) }</DialogTitle>
				</div>
			</DialogHeader>
			{ isStudio && (
				<FieldDescription>
					{ __( 'WordPress Studio always has its built-in skills. Pick which of yours it uses.' ) }
				</FieldDescription>
			) }
			{ /* The search is for shared skills, and a site may have none. */ }
			{ sharedSiteSkills?.length !== 0 && (
				<Input
					type="search"
					aria-label={ __( 'Search skills' ) }
					placeholder={ __( 'Search skills' ) }
					value={ search }
					onChange={ ( event ) => setSearch( event.target.value ) }
					autoFocus
				/>
			) }
			<div className={ styles.botSkills }>
				{ ! isStudio && (
					<div
						role="group"
						aria-label={ __( 'This bot’s skills' ) }
						className={ styles.botToolGroup }
					>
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
									aria-label={ sprintf( __( 'Edit %s' ), skill.name ) }
									onClick={ () => edit( skill ) }
								>
									{ __( 'Edit' ) }
								</Button>
								<Button
									variant="ghost"
									type="button"
									aria-label={ sprintf( __( 'Remove %s' ), skill.name ) }
									onClick={ () => {
										setSkills( skills.filter( ( item ) => item !== skill ) );
									} }
								>
									{ __( 'Remove' ) }
								</Button>
							</Field>
						) ) }
						<div>
							<Button type="button" variant="outline" onClick={ () => edit() }>
								{ __( 'Add skill' ) }
							</Button>
						</div>
					</div>
				) }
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
				{ ( sharedSiteSkills ? query : ! loadingGlobal ) &&
					groups.every( ( { items } ) => ! items.length ) && (
						<FieldDescription>
							{ query
								? __( 'No skills match' )
								: __( 'You have no skills yet. Add one in the Skills tab.' ) }
						</FieldDescription>
					) }
			</div>
			<DialogFooter>
				<Button type="button" variant="accent" onClick={ onDone }>
					{ __( 'Done' ) }
				</Button>
			</DialogFooter>
		</>
	);
}
