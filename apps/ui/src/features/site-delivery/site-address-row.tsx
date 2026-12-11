import { CloudIcon, GlobeIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { DestinationRow } from './destination-row';
import styles from './style.module.css';
import type { ReactNode } from 'react';

export function SiteAddressRow( {
	url,
	hostname,
	label,
	live = false,
	preview = false,
	disabled,
	onOpen,
	children,
}: {
	url: string;
	hostname: string;
	label: string;
	live?: boolean;
	preview?: boolean;
	disabled?: boolean;
	onOpen?: () => void;
	children?: ReactNode;
} ) {
	const connector = useConnector();
	return (
		<div
			className={ styles.siteAddressRow }
			role="group"
			aria-disabled={ disabled || undefined }
			aria-label={ preview ? sprintf( __( 'Preview: %s' ), label ) : label }
		>
			<DestinationRow
				render={ <a href={ url } target="_blank" rel="noopener noreferrer" /> }
				nativeButton={ false }
				role="link"
				icon={ live ? <CloudIcon /> : <GlobeIcon /> }
				label={ hostname }
				title={ hostname }
				aria-label={ sprintf(
					/* translators: %s: the preview or site hostname. */
					preview ? __( 'Open preview: %s' ) : __( 'Open %s' ),
					hostname
				) }
				disabled={ disabled }
				onClick={ ( event ) => {
					event.preventDefault();
					onOpen?.();
					void connector.openExternalUrl( url );
				} }
			/>
			{ children }
		</div>
	);
}
