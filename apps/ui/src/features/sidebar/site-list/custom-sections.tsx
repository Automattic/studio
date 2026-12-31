import {
	AlertDialog,
	Button,
	DialogContent,
	DialogFooter,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	SidebarIconButton,
	Menu,
} from '@studio/ds';
import {
	EllipsisVerticalIcon,
	PencilIcon,
	PlusIcon,
	SiteGlobeIcon,
	TrashIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ComponentProps } from 'react';
import type { SiteFilter } from '@/data/use-sidebar-view';
import { SiteFilterMenu } from './site-filters';
import { SiteSortMenuItems } from './sort-menu';
import styles from './style.module.css';

export function SiteGroupMenu( {
	name,
	sorts,
	onRename,
	onCreate,
	onRemove,
	filter,
	onFilter,
	onOpenAll,
}: {
	name?: string;
	sorts?: ComponentProps< typeof SiteSortMenuItems >;
	onRename?: () => void;
	onCreate?: () => void;
	onRemove?: () => void;
	filter: SiteFilter;
	onFilter?: ( filter: SiteFilter ) => void;
	onOpenAll?: () => void;
} ) {
	const [ confirming, setConfirming ] = useState( false );
	const cancelRef = useRef< HTMLButtonElement >( null );
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<SidebarIconButton
							className={ styles.groupHoverAction }
							icon={ <EllipsisVerticalIcon /> }
							label={ name ? sprintf( __( 'Options for %s' ), name ) : __( 'Site list options' ) }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="start">
					{ onOpenAll && (
						<>
							<Menu.Item onClick={ onOpenAll }>
								<SiteGlobeIcon />
								{ __( 'Manage sites' ) }
							</Menu.Item>
							<Menu.Separator />
						</>
					) }
					{ sorts && <SiteSortMenuItems { ...sorts } /> }
					{ onFilter && <SiteFilterMenu filter={ filter } onChange={ onFilter } /> }
					{ ( sorts || onFilter ) && ( onCreate || onRename ) && <Menu.Separator /> }
					{ onCreate && (
						<Menu.Item onClick={ onCreate }>
							<PlusIcon />
							{ __( 'New section' ) }
						</Menu.Item>
					) }
					{ onRename && (
						<Menu.Item onClick={ onRename }>
							<PencilIcon />
							{ __( 'Rename' ) }
						</Menu.Item>
					) }
					{ name && onRemove && (
						<>
							<Menu.Separator />
							<Menu.Item destructive onClick={ () => setConfirming( true ) }>
								<TrashIcon />
								{ __( 'Delete section' ) }
							</Menu.Item>
						</>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ name && onRemove && (
				<AlertDialog open={ confirming } onOpenChange={ setConfirming }>
					<DialogContent layout="compact" initialFocus={ cancelRef }>
						<DialogHeader>
							<DialogTitle>{ __( 'Delete section?' ) }</DialogTitle>
							<DialogDescription>
								{ sprintf( __( 'Sites in “%s” will move to Sites.' ), name ) }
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
			) }
		</>
	);
}
