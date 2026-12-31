import {
	Alert,
	AlertDialog,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldLabel,
	Input,
	Textarea,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { errorMessage, knownErrorDescription } from '@/data/app-messages';
import { useChangeKnowledge } from '@/data/queries/use-knowledge';
import { DiscardChangesDialog } from '@/features/dialogs';
import { PageTree, type PageNode } from './page-tree';
import styles from './style.module.css';
import type { KnowledgePageSummary } from '@studio/common/sites/knowledge';

export function PageError( { error }: { error: Error } ) {
	return (
		<Alert variant="destructive">{ knownErrorDescription( error ) ?? errorMessage( error ) }</Alert>
	);
}

export function PageFields( {
	title,
	content,
	onTitle,
	onContent,
	disabled,
}: {
	title: string;
	content: string;
	onTitle: ( title: string ) => void;
	onContent: ( content: string ) => void;
	disabled: boolean;
} ) {
	const id = useId();
	return (
		<>
			<Field>
				<FieldLabel htmlFor={ `${ id }-title` }>{ __( 'Title' ) }</FieldLabel>
				<Input
					id={ `${ id }-title` }
					autoFocus
					value={ title }
					disabled={ disabled }
					onChange={ ( event ) => onTitle( event.target.value ) }
				/>
			</Field>
			<Field>
				<FieldLabel htmlFor={ id }>{ __( 'Text (Markdown)' ) }</FieldLabel>
				<Textarea
					id={ id }
					rows={ 14 }
					sizing="fixed"
					value={ content }
					disabled={ disabled }
					onChange={ ( event ) => onContent( event.target.value ) }
				/>
			</Field>
		</>
	);
}

export function AddPageDialog( {
	inside,
	close,
	added,
}: {
	inside?: KnowledgePageSummary;
	close: () => void;
	added: ( id: number ) => void;
} ) {
	const change = useChangeKnowledge();
	const [ title, setTitle ] = useState( '' );
	const [ content, setContent ] = useState( '' );
	const [ discard, setDiscard ] = useState( false );
	const cancel = () => {
		if ( change.isPending ) return;
		if ( title || content ) setDiscard( true );
		else close();
	};
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && cancel() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ __( 'Add page' ) }</DialogTitle>
					{ inside && (
						<DialogDescription>
							{ sprintf(
								/* translators: %s: page title. */ __( 'Add a page inside %s.' ),
								inside.title
							) }
						</DialogDescription>
					) }
				</DialogHeader>
				<form
					className={ styles.form }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( ! title.trim() || ! content.trim() || change.isPending ) return;
						change.mutate(
							{ action: 'add', title, content, inside: inside?.id },
							{
								onSuccess: ( result ) => {
									close();
									if ( 'id' in result ) added( result.id );
								},
							}
						);
					} }
				>
					<PageFields
						title={ title }
						content={ content }
						onTitle={ setTitle }
						onContent={ setContent }
						disabled={ change.isPending }
					/>
					{ change.error && <PageError error={ change.error } /> }
					<DialogFooter>
						<Button disabled={ change.isPending } onClick={ cancel }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							variant="accent"
							type="submit"
							loading={ change.isPending }
							disabled={ ! title.trim() || ! content.trim() }
						>
							{ __( 'Add page' ) }
						</Button>
					</DialogFooter>
				</form>
				<DiscardChangesDialog open={ discard } onOpenChange={ setDiscard } onDiscard={ close } />
			</DialogContent>
		</Dialog>
	);
}

function withoutBranch( pages: PageNode[], id: number ): PageNode[] {
	return pages
		.filter( ( page ) => page.id !== id )
		.map( ( page ) => ( { ...page, children: withoutBranch( page.children, id ) } ) );
}

export function MovePageDialog( {
	page,
	roots,
	close,
	moved,
}: {
	page: KnowledgePageSummary;
	roots: PageNode[];
	close: () => void;
	moved: ( inside: number ) => void;
} ) {
	const change = useChangeKnowledge();
	const [ inside, setInside ] = useState( page.parent );
	const [ closed, setClosed ] = useState( new Set< number >() );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! change.isPending && close() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ sprintf( /* translators: %s: page title. */ __( 'Move %s' ), page.title ) }
					</DialogTitle>
					<DialogDescription>{ __( 'Choose where this page should go.' ) }</DialogDescription>
				</DialogHeader>
				<div className={ styles.destinations }>
					<Button
						variant="ghost"
						className={ styles.pageButton }
						aria-current={ inside === 0 ? 'true' : undefined }
						onClick={ () => setInside( 0 ) }
					>
						{ __( 'Top level' ) }
					</Button>
					<PageTree
						pages={ withoutBranch( roots, page.id ) }
						selected={ inside }
						isOpen={ ( id ) => ! closed.has( id ) }
						toggle={ ( id ) =>
							setClosed( ( old ) => {
								const next = new Set( old );
								if ( ! next.delete( id ) ) next.add( id );
								return next;
							} )
						}
						choose={ setInside }
					/>
				</div>
				{ change.error && <PageError error={ change.error } /> }
				<DialogFooter>
					<Button disabled={ change.isPending } onClick={ close }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="accent"
						loading={ change.isPending }
						disabled={ inside === page.parent }
						onClick={ () =>
							change.mutate(
								{ action: 'move', page: page.id, inside },
								{ onSuccess: () => moved( inside ) }
							)
						}
					>
						{ __( 'Move' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function DeletePageDialog( {
	page,
	count,
	close,
	deleted,
}: {
	page: KnowledgePageSummary;
	count: number;
	close: () => void;
	deleted: ( descendants?: 'keep' | 'delete' ) => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const change = useChangeKnowledge();
	const remove = ( descendants?: 'keep' | 'delete' ) =>
		change.mutate(
			{ action: 'delete', page: page.id, descendants },
			{ onSuccess: () => deleted( descendants ) }
		);
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && ! change.isPending && close() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf( /* translators: %s: page title. */ __( 'Delete %s?' ), page.title ) }
					</DialogTitle>
					<DialogDescription>
						{ count
							? sprintf(
									/* translators: %d: number of pages inside. */
									_n(
										'There is %d page inside. Keep it by moving it up one level, or delete it too.',
										'There are %d pages inside. Keep them by moving them up one level, or delete them too.',
										count
									),
									count
							  )
							: __( 'Your bots will no longer be able to read this page.' ) }
					</DialogDescription>
				</DialogHeader>
				{ change.error && <PageError error={ change.error } /> }
				<DialogFooter className={ styles.deleteActions }>
					<Button ref={ cancel } disabled={ change.isPending } onClick={ close }>
						{ __( 'Cancel' ) }
					</Button>
					{ count > 0 && (
						<Button
							disabled={ change.isPending }
							loading={
								change.isPending &&
								change.variables?.action === 'delete' &&
								change.variables.descendants === 'keep'
							}
							onClick={ () => remove( 'keep' ) }
						>
							{ __( 'Keep pages inside' ) }
						</Button>
					) }
					<Button
						variant="destructive"
						disabled={ change.isPending }
						loading={
							change.isPending &&
							change.variables?.action === 'delete' &&
							change.variables.descendants !== 'keep'
						}
						onClick={ () => remove( count ? 'delete' : undefined ) }
					>
						{ count ? __( 'Delete all' ) : __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
