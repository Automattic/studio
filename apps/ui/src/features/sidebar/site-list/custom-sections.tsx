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
import { createContext, useContext, useRef, useState } from 'react';
import type { UserPreferences } from '@/data/core';
import styles from './style.module.css';

type Section = NonNullable< UserPreferences[ 'sidebarSections' ] >[ number ];
export type SectionEditor = { siteId?: string; section?: Section };
export const SiteSectionContext = createContext<
	| {
			sections: Section[];
			move: ( siteId: string, sectionId?: string ) => void;
			create: ( siteId?: string ) => void;
	  }
	| undefined
>( undefined );

export function SiteSectionSubmenu( { siteId, pinned }: { siteId: string; pinned: boolean } ) {
	const context = useContext( SiteSectionContext );
	if ( ! context ) return null;
	const current = context.sections.find( ( section ) => section.siteIds.includes( siteId ) );
	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger>
				<FolderOpenIcon closed />
				{ __( 'Section' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				{ ( context.sections.length > 0 || pinned ) && (
					<>
						<Menu.RadioGroup
							value={ pinned ? undefined : current?.id ?? '' }
							onValueChange={ ( id: string ) => context.move( siteId, id || undefined ) }
						>
							<Menu.RadioItem value="">{ __( 'Sites' ) }</Menu.RadioItem>
							{ context.sections.map( ( section ) => (
								<Menu.RadioItem key={ section.id } value={ section.id }>
									{ section.name }
								</Menu.RadioItem>
							) ) }
						</Menu.RadioGroup>
						<Menu.Separator />
					</>
				) }
				<Menu.Item onClick={ () => context.create( siteId ) }>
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
	section: Section;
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
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<form
					className={ styles.sectionForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( name.trim() ) onSave( name.trim() );
					} }
				>
					<DialogHeader>
						<DialogTitle>
							{ editor.section ? __( 'Rename section' ) : __( 'New section' ) }
						</DialogTitle>
						{ ! editor.section && (
							<DialogDescription>
								{ __( 'Group related sites in your sidebar.' ) }
							</DialogDescription>
						) }
					</DialogHeader>
					<Input
						autoFocus
						aria-label={ __( 'Section name' ) }
						placeholder={ __( 'Section name' ) }
						value={ name }
						onChange={ ( event ) => setName( event.target.value ) }
					/>
					<DialogFooter>
						<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
						<Button variant="accent" type="submit" disabled={ ! name.trim() }>
							{ editor.section ? __( 'Save' ) : __( 'Create section' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
