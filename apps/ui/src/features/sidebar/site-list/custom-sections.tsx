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
import { EllipsisVerticalIcon, PencilIcon, PlusIcon, TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import type { SiteFilter } from '@/data/use-sidebar-view';
import { getSiteFilterLabel, SiteFilterMenu } from './site-filters';
import styles from './style.module.css';
import type { SidebarSection } from '@studio/common/lib/user-settings/sidebar-sections';

export function SectionActions( {
	section,
	onRename,
	onCreate,
	onRemove,
	filter,
	onFilter,
}: {
	section: SidebarSection;
	onRename: () => void;
	onCreate: () => void;
	onRemove: () => void;
	filter: SiteFilter;
	onFilter?: ( filter: SiteFilter ) => void;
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
							label={ sprintf( __( 'Options for %s' ), section.name ) }
							data-filtered={ filter !== 'all' || undefined }
							aria-description={ filter !== 'all' ? getSiteFilterLabel( filter ) : undefined }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="start">
					{ onFilter && <SiteFilterMenu filter={ filter } onChange={ onFilter } /> }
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
				<DialogContent layout="compact" initialFocus={ cancelRef }>
					<DialogHeader>
						<DialogTitle>{ __( 'Delete section?' ) }</DialogTitle>
						<DialogDescription>
							{ sprintf( __( 'Sites in “%s” will move to Sites.' ), section.name ) }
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
