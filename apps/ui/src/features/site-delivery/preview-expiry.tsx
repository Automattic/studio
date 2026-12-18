import { getSnapshotExpiry } from '@studio/common/lib/snapshots';
import { Button, Popover } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useConnector, type Snapshot } from '@/data/core';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';

export const PREVIEW_EXPIRATION_URL =
	'https://wordpress.studio/docs/preview-sites/#preview-expiration';

export function PreviewExpiryLink() {
	const connector = useConnector();
	return (
		<Button
			variant="inline-accent"
			size="inline"
			render={ <a href={ PREVIEW_EXPIRATION_URL } target="_blank" rel="noopener noreferrer" /> }
			nativeButton={ false }
			role="link"
			onClick={ ( event ) => {
				event.preventDefault();
				void connector.openExternalUrl( PREVIEW_EXPIRATION_URL );
			} }
		>
			{ __( 'Learn more' ) }
		</Button>
	);
}

export function PreviewExpiry( { snapshot }: { snapshot: Snapshot } ) {
	const locale = useUserLocale();
	return (
		<p className={ styles.previewExpiry }>
			<Popover.Root>
				<Popover.Trigger
					openOnHover
					render={
						<Button className={ styles.previewExpiryLink } variant="inline-link" size="inline" />
					}
				>
					{ __( 'Expires' ) }
				</Popover.Trigger>
				<Popover.Popup
					variant="tooltip"
					className={ styles.previewExpiryPopover }
					side="top"
					align="center"
					sideOffset={ 2 }
					aria-label={ __( 'Preview expiration' ) }
				>
					<div>
						{ __(
							'Preview sites are temporary. Updating your preview resets the expiration date.'
						) }{ ' ' }
						<PreviewExpiryLink />
					</div>
				</Popover.Popup>
			</Popover.Root>{ ' ' }
			{ new Date( getSnapshotExpiry( snapshot ) ).toLocaleDateString( locale, {
				month: 'short',
				day: 'numeric',
			} ) }
		</p>
	);
}
