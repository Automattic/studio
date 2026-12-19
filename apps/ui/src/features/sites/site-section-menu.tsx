import {
	hasSidebarSectionName,
	type SidebarSection,
} from '@studio/common/lib/user-settings/sidebar-sections';
import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogFooter,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	Field,
	FieldError,
	Input,
	Menu,
} from '@studio/ds';
import { FolderSectionIcon, PlusIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { createContext, useContext, useId, useRef, useState, type FormEvent } from 'react';
import { friendlyErrorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { customGroupId, getSiteGroupIds, mainSiteGroupId } from './site-section-order';
import styles from './site-menu/style.module.css';

const EMPTY_SECTIONS: SidebarSection[] = [];

export type SectionEditor =
	| { section: SidebarSection }
	| { section?: undefined; siteIds?: string[]; afterGroupId: string };
export const SiteSectionContext = createContext<
	| {
			sections: SidebarSection[];
			move: ( siteIds: string[], sectionId?: string ) => void;
			create: ( siteIds?: string[], sourceSiteId?: string ) => void;
	  }
	| undefined
>( undefined );

export function SiteSectionSubmenu( {
	siteIds,
	sourceSiteId = siteIds[ 0 ],
	pinned,
	onChoose,
}: {
	siteIds: string[];
	sourceSiteId?: string;
	pinned: boolean;
	onChoose?: () => void;
} ) {
	const context = useContext( SiteSectionContext );
	if ( ! context ) return null;
	const selected = new Set( siteIds );
	const groups = context.sections.filter( ( section ) =>
		section.siteIds.some( ( id ) => selected.has( id ) )
	);
	const current =
		! pinned && groups.length === 1 && siteIds.every( ( id ) => groups[ 0 ].siteIds.includes( id ) )
			? groups[ 0 ].id
			: '';
	const move = ( sectionId?: string ) => {
		context.move( siteIds, sectionId );
		onChoose?.();
	};

	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger>
				<FolderSectionIcon />
				{ __( 'Move to' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				{ context.sections.map( ( section ) => (
					<Menu.CheckboxItem
						key={ section.id }
						checked={ current === section.id }
						onCheckedChange={ ( checked ) => move( checked ? section.id : undefined ) }
						closeOnClick
					>
						<FolderSectionIcon />
						{ section.name }
					</Menu.CheckboxItem>
				) ) }
				{ context.sections.length > 0 && <Menu.Separator /> }
				<Menu.Item
					onClick={ () => {
						context.create( siteIds, sourceSiteId );
						onChoose?.();
					} }
				>
					<PlusIcon />
					{ __( 'New section' ) }
				</Menu.Item>
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}

export function SectionDialog( {
	editor,
	sections,
	onClose,
	onSave,
}: {
	editor: SectionEditor;
	sections: SidebarSection[];
	onClose: () => void;
	onSave: ( name: string ) => Promise< unknown >;
} ) {
	const [ name, setName ] = useState( editor.section?.name ?? '' );
	const [ saving, setSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( '' );
	const errorId = useId();
	const input = useRef< HTMLInputElement >( null );
	const revision = useRef( 0 );
	const trimmedName = name.trim();
	const duplicate = hasSidebarSectionName( sections, trimmedName, editor.section?.id );
	const error = duplicate ? __( 'A section with this name already exists.' ) : saveError;
	const failure = editor.section
		? __( 'Couldn’t rename the section. Try again.' )
		: __( 'Couldn’t create the section. Try again.' );
	const failureTitle = editor.section
		? __( 'Couldn’t rename the section' )
		: __( 'Couldn’t create the section' );
	const dismiss = () => {
		revision.current++;
		onClose();
	};
	const submit = async ( event: FormEvent< HTMLFormElement > ) => {
		event.preventDefault();
		if ( saving || ! trimmedName || duplicate ) return;
		const form = event.currentTarget;
		const started = revision.current;
		const stillOpen = () => form.isConnected && revision.current === started;
		setSaveError( '' );
		setSaving( true );
		try {
			await onSave( trimmedName );
			if ( stillOpen() ) dismiss();
		} catch ( cause ) {
			if ( stillOpen() ) setSaveError( friendlyErrorMessage( cause, failure ) );
			else {
				const description = knownErrorDescription( cause );
				toast.error( failureTitle, description ? { description } : undefined );
			}
		} finally {
			setSaving( false );
		}
	};
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && dismiss() }>
			<DialogContent layout="compact" initialFocus={ input }>
				<form className={ styles.sectionForm } onSubmit={ submit }>
					<DialogHeader>
						<DialogTitle>
							{ editor.section ? __( 'Rename section' ) : __( 'Create section' ) }
						</DialogTitle>
						<DialogDescription>
							{ editor.section
								? __( 'Group sites by client or project.' )
								: __( 'Group related sites in your sidebar.' ) }
						</DialogDescription>
					</DialogHeader>
					<Field>
						<Input
							ref={ input }
							onFocus={ ( event ) => {
								if ( editor.section ) event.target.select();
							} }
							aria-label={ __( 'Section name' ) }
							aria-describedby={ error ? errorId : undefined }
							aria-invalid={ !! error || undefined }
							placeholder={ __( 'Section name' ) }
							value={ name }
							disabled={ saving }
							onChange={ ( event ) => {
								setName( event.target.value );
								setSaveError( '' );
							} }
						/>
						{ error && <FieldError id={ errorId }>{ error }</FieldError> }
					</Field>
					<DialogFooter>
						<DialogClose render={ <Button variant="outline" /> } disabled={ saving }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button
							variant="accent"
							type="submit"
							loadingMode="replace"
							loading={ saving }
							disabled={ ! trimmedName || duplicate }
						>
							{ editor.section ? __( 'Save' ) : __( 'Create section' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function saveNewSiteSection(
	saveForForm: ReturnType< typeof useSidebarPreferences >[ 'saveForForm' ],
	editor: Extract< SectionEditor, { section?: undefined } >,
	name: string,
	groupIds: string[],
	mainGroupId: string
) {
	const sectionId = crypto.randomUUID();
	const afterGroupId = groupIds.includes( editor.afterGroupId ) ? editor.afterGroupId : mainGroupId;
	return saveForForm( {
		sidebarSectionChange: { type: 'create', sectionId, name, siteIds: editor.siteIds },
		sidebarGroupOrder: groupIds.flatMap( ( id ) =>
			id === afterGroupId ? [ id, customGroupId( sectionId ) ] : [ id ]
		),
	} );
}

export function useSiteSectionMenu( siteId: string, pinned: boolean ) {
	const {
		customSections = EMPTY_SECTIONS,
		groupOrder,
		saveForForm,
		moveSitesToSection,
	} = useSidebarPreferences();
	const [ editor, setEditor ] = useState< { siteId: string; afterGroupId: string } | null >( null );
	const mainGroupId = mainSiteGroupId;

	return {
		sectionMenu: (
			<SiteSectionContext.Provider
				value={ {
					sections: customSections,
					move: moveSitesToSection,
					create: () => {
						const currentSection = customSections.find( ( section ) =>
							section.siteIds.includes( siteId )
						);
						const afterGroupId = pinned
							? 'pinned'
							: currentSection
							? customGroupId( currentSection.id )
							: mainGroupId;
						setEditor( { siteId, afterGroupId } );
					},
				} }
			>
				<SiteSectionSubmenu siteIds={ [ siteId ] } pinned={ pinned } />
			</SiteSectionContext.Provider>
		),
		sectionDialog: editor?.siteId === siteId && (
			<SectionDialog
				editor={ editor }
				sections={ customSections }
				onClose={ () => setEditor( null ) }
				onSave={ async ( name ) => {
					const groupIds = getSiteGroupIds(
						[
							'pinned',
							mainGroupId,
							...customSections.map( ( section ) => customGroupId( section.id ) ),
							'recent',
						],
						groupOrder
					);
					await saveNewSiteSection(
						saveForForm,
						{ ...editor, siteIds: [ siteId ] },
						name,
						groupIds,
						mainGroupId
					);
				} }
			/>
		),
	};
}
