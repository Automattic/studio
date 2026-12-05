import {
	hasSidebarSectionName,
	type SidebarSection,
} from '@studio/common/lib/user-settings/sidebar-sections';
import {
	AlertDialog,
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
	IconButton,
	Input,
	Menu,
} from '@studio/ds';
import {
	EllipsisVerticalIcon,
	FolderOpenIcon,
	PencilIcon,
	PlusIcon,
	TrashIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { createContext, useContext, useId, useRef, useState } from 'react';
import styles from './style.module.css';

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
				<FolderOpenIcon closed />
				{ __( 'Section' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				{ context.sections.map( ( section ) => (
					<Menu.CheckboxItem
						key={ section.id }
						className={ styles.sectionChoice }
						checked={ current === section.id }
						onCheckedChange={ ( checked ) => move( checked ? section.id : undefined ) }
						closeOnClick
					>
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

export function SectionActions( {
	section,
	onRename,
	onCreate,
	onRemove,
}: {
	section: SidebarSection;
	onRename: () => void;
	onCreate: () => void;
	onRemove: () => void;
} ) {
	const [ confirming, setConfirming ] = useState( false );
	const cancelRef = useRef< HTMLButtonElement >( null );
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<IconButton
							variant="muted-ghost"
							className={ styles.groupHoverAction }
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf( __( 'Options for %s' ), section.name ) }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="start">
					<Menu.Item onClick={ onRename }>
						<PencilIcon />
						{ __( 'Rename' ) }
					</Menu.Item>
					<Menu.Item onClick={ onCreate }>
						<PlusIcon />
						{ __( 'New section' ) }
					</Menu.Item>
					<Menu.Separator />
					<Menu.Item destructive onClick={ () => setConfirming( true ) }>
						<TrashIcon />
						{ __( 'Delete section' ) }
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
			<AlertDialog open={ confirming } onOpenChange={ setConfirming }>
				<DialogContent layout="confirmation" initialFocus={ cancelRef }>
					<DialogHeader>
						<DialogTitle>{ __( 'Delete section?' ) }</DialogTitle>
						<DialogDescription>
							{ sprintf(
								__( '“%s” will be removed. The sites in this section are kept.' ),
								section.name
							) }
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button ref={ cancelRef } onClick={ () => setConfirming( false ) }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							variant="destructive"
							onClick={ () => {
								setConfirming( false );
								onRemove();
							} }
						>
							{ __( 'Delete' ) }
						</Button>
					</DialogFooter>
				</DialogContent>
			</AlertDialog>
		</>
	);
}

export function SectionDialog( {
	editor,
	onClose,
	onSave,
}: {
	editor: SectionEditor;
	onClose: () => void;
	onSave: ( name: string ) => void;
} ) {
	const [ name, setName ] = useState( editor.section?.name ?? '' );
	const sections = useContext( SiteSectionContext )?.sections ?? [];
	const errorId = useId();
	const input = useRef< HTMLInputElement >( null );
	const trimmedName = name.trim();
	const duplicate = hasSidebarSectionName( sections, trimmedName, editor.section?.id );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" initialFocus={ input }>
				<form
					className={ styles.sectionForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( trimmedName && ! duplicate ) onSave( trimmedName );
					} }
				>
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
							aria-describedby={ duplicate ? errorId : undefined }
							aria-invalid={ duplicate || undefined }
							placeholder={ __( 'Section name' ) }
							value={ name }
							onChange={ ( event ) => setName( event.target.value ) }
						/>
						{ duplicate && (
							<FieldError id={ errorId }>
								{ __( 'A section with this name already exists.' ) }
							</FieldError>
						) }
					</Field>
					<DialogFooter>
						<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
						<Button variant="accent" type="submit" disabled={ ! trimmedName || duplicate }>
							{ editor.section ? __( 'Save' ) : __( 'Create section' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
