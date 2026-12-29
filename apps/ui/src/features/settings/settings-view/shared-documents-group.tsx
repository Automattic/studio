import {
	Alert,
	AlertDialog,
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldLabel,
	IconButton,
	Input,
	Menu,
	Textarea,
} from '@studio/ds';
import { EllipsisVerticalIcon, TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { errorMessage, knownErrorDescription } from '@/data/app-messages';
import {
	useChangeSharedDocument,
	useSharedDocument,
	useSharedDocuments,
} from '@/data/queries/use-shared-documents';
import { DiscardChangesDialog } from '@/features/dialogs';
import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';
import type { SharedDocument, SharedDocumentSummary } from '@studio/common/sites/shared-documents';

function DocumentError( { error }: { error: Error } ) {
	return (
		<Alert variant="destructive">{ knownErrorDescription( error ) ?? errorMessage( error ) }</Alert>
	);
}

function DocumentForm( {
	document,
	initial: loaded,
	onClose,
}: {
	document?: number;
	initial?: SharedDocument;
	onClose: () => void;
} ) {
	const id = useId();
	const [ initial ] = useState( loaded );
	const [ title, setTitle ] = useState( initial?.title ?? '' );
	const [ content, setContent ] = useState( initial?.content ?? '' );
	const [ discard, setDiscard ] = useState( false );
	const save = useChangeSharedDocument();
	const dirty = title !== ( initial?.title ?? '' ) || content !== ( initial?.content ?? '' );
	const close = () => {
		if ( save.isPending ) return;
		if ( dirty ) setDiscard( true );
		else onClose();
	};
	const date = initial && new Date( initial.modified.replace( ' ', 'T' ) );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && close() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ initial?.title ?? __( 'Add document' ) }</DialogTitle>
					<DialogDescription>
						{ initial && date && Number.isFinite( date.getTime() )
							? initial.changedBy
								? sprintf(
										/* translators: 1: date and time, 2: name of the bot that changed the document. */
										__( 'Last changed %1$s by %2$s' ),
										date.toLocaleString(),
										initial.changedBy
								  )
								: sprintf(
										/* translators: %s: date and time. */
										__( 'Last changed %s by you' ),
										date.toLocaleString()
								  )
							: __( 'Write the document in Markdown.' ) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( save.isPending || ! dirty || ! title.trim() || ( ! initial && ! content.trim() ) )
							return;
						save.mutate(
							initial && document !== undefined
								? { action: 'save', document, changed: initial.changed, content }
								: { action: 'add', title: title.trim(), content },
							{ onSuccess: onClose }
						);
					} }
				>
					{ ! initial && (
						<Field>
							<FieldLabel htmlFor={ `${ id }-title` }>{ __( 'Title' ) }</FieldLabel>
							<Input
								id={ `${ id }-title` }
								autoFocus
								value={ title }
								disabled={ save.isPending }
								onChange={ ( event ) => setTitle( event.target.value ) }
							/>
						</Field>
					) }
					<Field>
						<FieldLabel htmlFor={ id }>{ __( 'Text (Markdown)' ) }</FieldLabel>
						<Textarea
							id={ id }
							autoFocus={ !! initial }
							sizing="fixed"
							rows={ 14 }
							value={ content }
							disabled={ save.isPending }
							onChange={ ( event ) => setContent( event.target.value ) }
						/>
					</Field>
					{ save.error && <DocumentError error={ save.error } /> }
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ save.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button
							variant="accent"
							type="submit"
							loading={ save.isPending }
							disabled={ ! dirty || ! title.trim() || ( ! initial && ! content.trim() ) }
						>
							{ initial ? __( 'Save' ) : __( 'Add document' ) }
						</Button>
					</DialogFooter>
				</form>
				<DiscardChangesDialog open={ discard } onOpenChange={ setDiscard } onDiscard={ onClose } />
			</DialogContent>
		</Dialog>
	);
}

function EditDocument( {
	document,
	onClose,
}: {
	document: SharedDocumentSummary;
	onClose: () => void;
} ) {
	const { data, error, isFetching, refetch } = useSharedDocument( document.id );
	if ( data ) return <DocumentForm document={ document.id } initial={ data } onClose={ onClose } />;
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ document.title }</DialogTitle>
				</DialogHeader>
				{ error ? (
					<DocumentError error={ error } />
				) : (
					<DialogDescription role="status">{ __( 'Loading document…' ) }</DialogDescription>
				) }
				<DialogFooter>
					<DialogClose render={ <Button /> }>{ __( 'Cancel' ) }</DialogClose>
					{ error && (
						<Button loading={ isFetching } onClick={ () => void refetch() }>
							{ __( 'Retry' ) }
						</Button>
					) }
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function DeleteDocument( {
	document,
	onClose,
}: {
	document: SharedDocumentSummary;
	onClose: () => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const remove = useChangeSharedDocument();
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && ! remove.isPending && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf( /* translators: %s: document title. */ __( 'Delete %s?' ), document.title ) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'Your bots will no longer be able to read this document.' ) }
					</DialogDescription>
				</DialogHeader>
				{ remove.error && <DocumentError error={ remove.error } /> }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loading={ remove.isPending }
						onClick={ () =>
							remove.mutate( { action: 'delete', document: document.id }, { onSuccess: onClose } )
						}
					>
						{ __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

export function SharedDocumentsGroup() {
	const { data, error, isFetching, refetch } = useSharedDocuments();
	const [ search, setSearch ] = useState( '' );
	const [ dialog, setDialog ] = useState<
		{ action: 'add' } | { action: 'edit' | 'delete'; document: SharedDocumentSummary } | null
	>( null );
	const close = () => setDialog( null );
	const showSearch = ( data?.length ?? 0 ) > 5;
	const shown = data?.filter(
		( { title } ) =>
			! showSearch || title.toLocaleLowerCase().includes( search.trim().toLocaleLowerCase() )
	);
	return (
		<SettingsGroup
			title={ __( 'Shared documents' ) }
			description={ __(
				'Keep facts about your business, clients, style and decisions in one place your bots can read.'
			) }
		>
			{ showSearch && (
				<SettingsRow title={ __( 'Search documents' ) } showCopyLink={ false }>
					<Input
						type="search"
						aria-label={ __( 'Search documents' ) }
						value={ search }
						onChange={ ( event ) => setSearch( event.target.value ) }
					/>
				</SettingsRow>
			) }
			{ shown?.map( ( document ) => (
				<SettingsRow key={ document.id } title={ document.title } showCopyLink={ false }>
					<Button
						aria-label={ sprintf(
							/* translators: %s: document title. */ __( 'Open %s' ),
							document.title
						) }
						onClick={ () => setDialog( { action: 'edit', document } ) }
					>
						{ __( 'Open' ) }
					</Button>
					<Menu.Root>
						<Menu.Trigger
							render={
								<IconButton
									icon={ <EllipsisVerticalIcon /> }
									label={ sprintf(
										/* translators: %s: document title. */ __( 'Actions for %s' ),
										document.title
									) }
								/>
							}
						/>
						<Menu.Popup side="bottom" align="end">
							<Menu.Item destructive onClick={ () => setDialog( { action: 'delete', document } ) }>
								<TrashIcon />
								{ __( 'Delete' ) }
							</Menu.Item>
						</Menu.Popup>
					</Menu.Root>
				</SettingsRow>
			) ) }
			<SettingsRow
				title={ __( 'Add document' ) }
				showCopyLink={ false }
				description={
					showSearch && ! shown?.length ? __( 'No documents match your search.' ) : undefined
				}
				error={ error && ! isFetching ? errorMessage( error ) : undefined }
			>
				{ error && (
					<Button loading={ isFetching } onClick={ () => void refetch() }>
						{ __( 'Retry' ) }
					</Button>
				) }
				<Button
					loading={ ! data && isFetching }
					disabled={ ! data }
					onClick={ () => setDialog( { action: 'add' } ) }
				>
					{ __( 'Add document' ) }
				</Button>
			</SettingsRow>
			{ dialog?.action === 'add' && <DocumentForm onClose={ close } /> }
			{ dialog?.action === 'edit' && (
				<EditDocument document={ dialog.document } onClose={ close } />
			) }
			{ dialog?.action === 'delete' && (
				<DeleteDocument document={ dialog.document } onClose={ close } />
			) }
		</SettingsGroup>
	);
}
