import { Button, Input, Spinner } from '@studio/ds';
import { ArrowLeftIcon, PlusIcon } from '@studio/ds/icons';
import { useBlocker } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
	KnowledgeUnavailable,
	useChangeKnowledge,
	useKnowledge,
	useKnowledgePage,
} from '@/data/queries/use-knowledge';
import { Markdown } from '@/features/chats';
import { DiscardChangesDialog } from '@/features/dialogs';
import { WorkspaceHeader } from '@/features/sidebar';
import {
	AddPageDialog,
	DeletePageDialog,
	MovePageDialog,
	PageError,
	PageFields,
} from './page-dialogs';
import {
	filterTree,
	makeTree,
	PageMenu,
	pagePath,
	PageTree,
	type PageAction,
	type PageNode,
} from './page-tree';
import styles from './style.module.css';
import type { KnowledgePage, KnowledgePageSummary } from '@studio/common/sites/knowledge';

const expandedBySite = new Map< string | undefined, Set< number > >();

function LoadError( {
	error,
	retry,
	fetching,
}: {
	error: Error;
	retry: () => void;
	fetching: boolean;
} ) {
	if ( error instanceof KnowledgeUnavailable )
		return <p className={ styles.description }>{ error.message }</p>;
	return (
		<>
			<PageError error={ error } />
			<Button loading={ fetching } onClick={ retry }>
				{ __( 'Retry' ) }
			</Button>
		</>
	);
}

function Loading( { page = false }: { page?: boolean } ) {
	return (
		<p role="status" className={ styles.status }>
			<Spinner aria-hidden="true" />
			{ page ? __( 'Loading page…' ) : __( 'Loading pages…' ) }
		</p>
	);
}

function LastChange( {
	page,
	live,
}: {
	page: Pick< KnowledgePage, 'modified' | 'changedBy' >;
	live: boolean;
} ) {
	// A live site sends UTC; this computer's home sends a local wall-clock time.
	const date = new Date( page.modified.replace( ' ', 'T' ) );
	if ( ! Number.isFinite( date.getTime() ) ) return null;
	return (
		<p className={ `${ styles.description } ${ styles.changed }` }>
			{ page.changedBy
				? sprintf(
						/* translators: 1: date and time, 2: editor name. */ __( 'Last changed %1$s by %2$s' ),
						date.toLocaleString(),
						page.changedBy
				  )
				: live
				? sprintf(
						/* translators: %s: date and time. */ __( 'Last changed %s' ),
						date.toLocaleString()
				  )
				: sprintf(
						/* translators: %s: date and time. */ __( 'Last changed %s by you' ),
						date.toLocaleString()
				  ) }
		</p>
	);
}

function EditPage( { initial, close }: { initial: KnowledgePage; close: () => void } ) {
	const [ original ] = useState( initial );
	const [ title, setTitle ] = useState( original.title );
	const [ content, setContent ] = useState( original.content );
	const [ discard, setDiscard ] = useState( false );
	const save = useChangeKnowledge();
	const dirty = title !== original.title || content !== original.content;
	const blocker = useBlocker( {
		withResolver: true,
		shouldBlockFn: ( { current, next } ) =>
			dirty &&
			( current.pathname !== next.pathname ||
				( 'site' in current.search ? current.search.site : undefined ) !==
					( 'site' in next.search ? next.search.site : undefined ) ||
				( 'page' in current.search ? current.search.page : undefined ) !==
					( 'page' in next.search ? next.search.page : undefined ) ),
		enableBeforeUnload: dirty,
	} );
	return (
		<>
			<form
				className={ styles.form }
				onSubmit={ ( event ) => {
					event.preventDefault();
					if ( ! dirty || ! title.trim() || save.isPending ) return;
					save.mutate(
						{ action: 'save', page: original.id, changed: original.changed, title, content },
						{ onSuccess: close }
					);
				} }
			>
				<PageFields
					title={ title }
					content={ content }
					onTitle={ setTitle }
					onContent={ setContent }
					disabled={ save.isPending }
				/>
				{ save.error && <PageError error={ save.error } /> }
				<div className={ styles.editActions }>
					<Button
						disabled={ save.isPending }
						onClick={ () => ( dirty ? setDiscard( true ) : close() ) }
					>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="accent"
						type="submit"
						loading={ save.isPending }
						disabled={ ! dirty || ! title.trim() }
					>
						{ __( 'Save' ) }
					</Button>
				</div>
			</form>
			<DiscardChangesDialog
				open={ discard || blocker.status === 'blocked' }
				onOpenChange={ ( open ) => {
					if ( ! open ) {
						setDiscard( false );
						blocker.reset?.();
					}
				} }
				onDiscard={ () => {
					blocker.proceed?.();
					close();
				} }
			/>
		</>
	);
}

function OpenPage( {
	site,
	page,
	nodes,
	onAction,
	editing,
	setEditing,
}: {
	site?: string;
	page: number;
	nodes: Map< number, PageNode >;
	onAction?: ( action: PageAction, page: KnowledgePageSummary ) => void;
	editing: boolean;
	setEditing: ( editing: boolean ) => void;
} ) {
	const query = useKnowledgePage( page, site );
	const heading = useRef< HTMLHeadingElement >( null );
	const edited = useRef( false );
	useEffect( () => {
		if ( edited.current && ! editing ) heading.current?.focus();
		edited.current = editing;
	}, [ editing ] );
	if ( query.error && ( ! query.data || query.error instanceof KnowledgeUnavailable ) )
		return (
			<LoadError
				error={ query.error }
				retry={ () => void query.refetch() }
				fetching={ query.isFetching }
			/>
		);
	if ( ! query.data ) return <Loading page />;
	const loaded = query.data;
	const path = pagePath( nodes, nodes.get( page )?.parent ?? loaded.parent );
	return (
		<>
			<p className={ styles.description }>
				{ path.length ? path.map( ( item ) => item.title ).join( ' › ' ) : __( 'Top level' ) }
			</p>
			{ onAction && editing && 'changed' in loaded && typeof loaded.changed === 'string' ? (
				<EditPage
					initial={ { ...loaded, changed: loaded.changed } }
					close={ () => {
						setEditing( false );
						void query.refetch();
					} }
				/>
			) : (
				<>
					<div className={ styles.heading }>
						<h2 tabIndex={ -1 } ref={ heading }>
							{ loaded.title }
						</h2>
						{ onAction && (
							<div className={ styles.controls }>
								<Button onClick={ () => setEditing( true ) }>{ __( 'Edit' ) }</Button>
								<PageMenu page={ nodes.get( page ) ?? loaded } onAction={ onAction } />
							</div>
						) }
					</div>
					<LastChange page={ loaded } live={ !! site } />
					<Markdown>{ loaded.content }</Markdown>
				</>
			) }
		</>
	);
}

function branchSize( page: PageNode ): number {
	return page.children.reduce( ( total, child ) => total + 1 + branchSize( child ), 0 );
}

export function KnowledgeScreen( {
	source,
	canChange,
	page,
	openPage,
}: {
	source?: { id: string; name: string };
	canChange: boolean;
	page?: number;
	openPage: ( page?: number, replace?: boolean ) => void;
} ) {
	const site = source?.id;
	const query = useKnowledge( site );
	const pages = query.error instanceof KnowledgeUnavailable ? undefined : query.data;
	const { roots, nodes } = useMemo( () => makeTree( pages ?? [] ), [ pages ] );
	const [ expanded ] = useState( () => {
		const saved = expandedBySite.get( site ) ?? new Set< number >();
		expandedBySite.set( site, saved );
		return saved;
	} );
	const [ open, setOpen ] = useState( () => new Set( expanded ) );
	const [ search, setSearch ] = useState( '' );
	const [ editingPage, setEditingPage ] = useState< number >();
	const editing = page !== undefined && editingPage === page;
	const [ dialog, setDialog ] = useState< {
		action: PageAction;
		page?: KnowledgePageSummary;
	} | null >( null );
	const term = search.trim().toLocaleLowerCase();
	const visible = term ? filterTree( roots, term ) : roots;
	const close = () => setDialog( null );
	const onAction = ( action: PageAction, target: KnowledgePageSummary ) =>
		setDialog( { action, page: target } );
	const affected = dialog?.page && nodes.get( dialog.page.id );
	const hasPage = page !== undefined && ( ! site || roots.length > 0 );
	useEffect( () => {
		const ancestors = page === undefined ? [] : pagePath( nodes, nodes.get( page )?.parent ?? 0 );
		if ( ancestors.length ) {
			ancestors.forEach( ( item ) => expanded.add( item.id ) );
			setOpen( new Set( expanded ) );
		}
	}, [ expanded, nodes, page ] );
	const [ searchClosed, setSearchClosed ] = useState( new Set< number >() );
	const toggle = ( id: number ) => {
		if ( term ) {
			setSearchClosed( ( old ) => {
				const next = new Set( old );
				if ( ! next.delete( id ) ) next.add( id );
				return next;
			} );
		} else {
			if ( ! expanded.delete( id ) ) expanded.add( id );
			setOpen( new Set( expanded ) );
		}
	};
	return (
		<>
			<WorkspaceHeader />
			<section className={ styles.screen } aria-label={ __( 'Knowledge' ) }>
				<div
					className={ styles.layout }
					data-page-open={ hasPage || undefined }
					data-empty={ ( ! roots.length && ! hasPage ) || undefined }
				>
					{ source && (
						<div className={ `${ styles.heading } ${ styles.siteHeading }` }>
							<h1>
								{ sprintf( /* translators: %s: site name. */ __( 'Knowledge: %s' ), source.name ) }
							</h1>
						</div>
					) }
					<div className={ styles.treePane }>
						{ ! source && (
							<div className={ styles.heading }>
								<h1>{ __( 'Knowledge' ) }</h1>
								{ canChange && pages && (
									<Button
										variant="accent"
										disabled={ editing }
										onClick={ () => setDialog( { action: 'add' } ) }
									>
										<PlusIcon data-icon="inline-start" />
										{ __( 'Add page' ) }
									</Button>
								) }
							</div>
						) }
						{ query.error && (
							<LoadError
								error={ query.error }
								retry={ () => void query.refetch() }
								fetching={ query.isFetching }
							/>
						) }
						{ query.isPending ? (
							<Loading />
						) : (
							pages &&
							( roots.length ? (
								<>
									<Input
										type="search"
										aria-label={ __( 'Search pages' ) }
										placeholder={ __( 'Search pages' ) }
										value={ search }
										onChange={ ( event ) => {
											setSearch( event.target.value );
											setSearchClosed( new Set() );
										} }
									/>
									{ visible.length ? (
										<PageTree
											pages={ visible }
											isOpen={ ( id ) => ( term ? ! searchClosed.has( id ) : open.has( id ) ) }
											toggle={ toggle }
											choose={ openPage }
											selected={ page }
											onAction={ canChange ? onAction : undefined }
											actionsDisabled={ editing }
										/>
									) : (
										<p role="status" className={ styles.description }>
											{ __( 'No matching pages' ) }
										</p>
									) }
								</>
							) : (
								<p className={ styles.description }>
									{ canChange
										? __(
												'Keep facts about your business, clients, style and decisions here. Every bot can read these pages and add to them.'
										  )
										: __( 'No pages yet.' ) }
								</p>
							) )
						) }
					</div>
					{ hasPage ? (
						<div className={ styles.pagePane }>
							<Button variant="ghost" className={ styles.back } onClick={ () => openPage() }>
								<ArrowLeftIcon data-icon="inline-start" />
								{ __( 'Back to pages' ) }
							</Button>
							<OpenPage
								key={ page }
								site={ site }
								page={ page }
								nodes={ nodes }
								onAction={ canChange ? onAction : undefined }
								editing={ editing }
								setEditing={ ( active ) => setEditingPage( active ? page : undefined ) }
							/>
						</div>
					) : (
						roots.length > 0 && (
							<div className={ `${ styles.pagePane } ${ styles.placeholder }` }>
								<p className={ styles.description }>{ __( 'Pick a page to read.' ) }</p>
							</div>
						)
					) }
				</div>
			</section>
			{ dialog?.action === 'add' && (
				<AddPageDialog inside={ dialog.page } close={ close } added={ openPage } />
			) }
			{ dialog?.action === 'move' && affected && (
				<MovePageDialog
					page={ affected }
					roots={ roots }
					close={ close }
					moved={ ( inside ) => {
						pagePath( nodes, inside ).forEach( ( item ) => expanded.add( item.id ) );
						setOpen( new Set( expanded ) );
						close();
					} }
				/>
			) }
			{ dialog?.action === 'delete' && dialog.page && (
				<DeletePageDialog
					page={ dialog.page }
					count={ affected ? branchSize( affected ) : 0 }
					close={ close }
					deleted={ ( choice ) => {
						if (
							page === dialog.page?.id ||
							( choice === 'delete' &&
								page !== undefined &&
								pagePath( nodes, page ).some( ( item ) => item.id === dialog.page?.id ) )
						) {
							openPage( dialog.page?.parent || undefined, true );
						}
						close();
					} }
				/>
			) }
		</>
	);
}
