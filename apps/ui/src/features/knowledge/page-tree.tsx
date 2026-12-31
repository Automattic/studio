import { Button, IconButton, Menu } from '@studio/ds';
import {
	ArrowRightIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	EllipsisVerticalIcon,
	PlusIcon,
	TrashIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';
import type { KnowledgePageSummary } from '@studio/common/sites/knowledge';

export type PageAction = 'add' | 'move' | 'delete';
export type PageNode = KnowledgePageSummary & { children: PageNode[] };

export function makeTree( pages: KnowledgePageSummary[] ) {
	const nodes = new Map(
		pages.map( ( page ): [ number, PageNode ] => [ page.id, { ...page, children: [] } ] )
	);
	const roots: PageNode[] = [];
	for ( const page of [ ...nodes.values() ].sort( ( a, b ) => a.title.localeCompare( b.title ) ) ) {
		( nodes.get( page.parent )?.children ?? roots ).push( page );
	}
	return { roots, nodes };
}

export function pagePath( nodes: Map< number, PageNode >, id: number ) {
	const path: PageNode[] = [];
	const seen = new Set< number >();
	for (
		let page = nodes.get( id );
		page && ! seen.has( page.id );
		page = nodes.get( page.parent )
	) {
		path.push( page );
		seen.add( page.id );
	}
	return path.reverse();
}

export function filterTree( pages: PageNode[], term: string ): PageNode[] {
	return pages.flatMap( ( page ) => {
		const children = filterTree( page.children, term );
		return children.length || page.title.toLocaleLowerCase().includes( term )
			? [ { ...page, children } ]
			: [];
	} );
}

export function PageMenu( {
	page,
	onAction,
}: {
	page: KnowledgePageSummary;
	onAction: ( action: PageAction, page: KnowledgePageSummary ) => void;
} ) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						variant="ghost"
						icon={ <EllipsisVerticalIcon /> }
						label={ sprintf(
							/* translators: %s: page title. */ __( 'Actions for %s' ),
							page.title
						) }
					/>
				}
			/>
			<Menu.Popup align="end">
				<Menu.Item onClick={ () => onAction( 'add', page ) }>
					<PlusIcon />
					{ __( 'Add page inside' ) }
				</Menu.Item>
				<Menu.Item onClick={ () => onAction( 'move', page ) }>
					<ArrowRightIcon />
					{ __( 'Move' ) }
				</Menu.Item>
				<Menu.Separator />
				<Menu.Item destructive onClick={ () => onAction( 'delete', page ) }>
					<TrashIcon />
					{ __( 'Delete' ) }
				</Menu.Item>
			</Menu.Popup>
		</Menu.Root>
	);
}

type TreeProps = {
	pages: PageNode[];
	selected?: number;
	isOpen: ( id: number ) => boolean;
	toggle: ( id: number ) => void;
	choose: ( id: number ) => void;
	onAction?: ( action: PageAction, page: KnowledgePageSummary ) => void;
	actionsDisabled?: boolean;
};

export function PageTree( {
	pages,
	selected,
	isOpen,
	toggle,
	choose,
	onAction,
	actionsDisabled,
}: TreeProps ) {
	return (
		<ul className={ styles.tree }>
			{ pages.map( ( page ) => {
				const expanded = isOpen( page.id );
				return (
					<li key={ page.id }>
						<div className={ styles.row }>
							{ page.children.length > 0 ? (
								<IconButton
									variant="ghost"
									data-toggle-highlight="false"
									label={ sprintf(
										/* translators: %s: page title. */ expanded
											? __( 'Collapse %s' )
											: __( 'Expand %s' ),
										page.title
									) }
									icon={ expanded ? <ChevronDownIcon /> : <ChevronRightIcon /> }
									aria-expanded={ expanded }
									onClick={ () => toggle( page.id ) }
								/>
							) : (
								<span className={ styles.leaf } />
							) }
							<Button
								variant="ghost"
								className={ styles.pageButton }
								aria-current={ selected === page.id ? 'page' : undefined }
								onClick={ () => choose( page.id ) }
							>
								{ page.title }
							</Button>
							{ onAction && ! actionsDisabled && (
								<span className={ styles.actions }>
									<PageMenu page={ page } onAction={ onAction } />
								</span>
							) }
						</div>
						{ expanded && page.children.length > 0 && (
							<PageTree
								pages={ page.children }
								selected={ selected }
								isOpen={ isOpen }
								toggle={ toggle }
								choose={ choose }
								onAction={ onAction }
								actionsDisabled={ actionsDisabled }
							/>
						) }
					</li>
				);
			} ) }
		</ul>
	);
}
