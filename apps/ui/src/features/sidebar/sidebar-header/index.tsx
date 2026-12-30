import { EllipsisVerticalIcon } from '@studio/ds/icons';
import { SidebarIconButton } from '@studio/ds';
import { __ } from '@wordpress/i18n';

import { useConnector } from '@/data/core';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import styles from './style.module.css';
import type { MouseEvent } from 'react';

export function SidebarHeader() {
	const connector = useConnector();
	const collapsed = useSidebarCollapsed();
	const handleOpenAppMenu = ( event: MouseEvent< HTMLButtonElement > ) => {
		const rect = event.currentTarget.getBoundingClientRect();
		void connector.popupAppMenu( { x: Math.round( rect.left ), y: Math.round( rect.bottom ) } );
	};
	return (
		<div className={ styles.root }>
			{ connector.showsAppMenuButton && (
				<SidebarIconButton
					icon={ <EllipsisVerticalIcon /> }
					label={ __( 'Menu' ) }
					tabIndex={ collapsed ? -1 : undefined }
					onClick={ handleOpenAppMenu }
				/>
			) }
		</div>
	);
}
