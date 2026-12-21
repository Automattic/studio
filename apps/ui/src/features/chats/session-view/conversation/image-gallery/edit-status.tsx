import { Button } from '@studio/ds';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { __, _n, sprintf } from '@wordpress/i18n';
import { SESSIONS_QUERY_KEY, useConnector } from '@/data/core';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import styles from './style.module.css';
import type { GalleryUpdate } from '@studio/agent/protocol/gallery-edit';

export function GalleryEditStatus( {
	sessionId,
	update,
	undone,
	disabled,
}: {
	sessionId: string;
	update: GalleryUpdate;
	undone: boolean;
	disabled: boolean;
} ) {
	const connector = useConnector();
	const preview = useSessionPreviewActions();
	const client = useQueryClient();
	const { count, change, failed } = update;
	const undo = useMutation( {
		mutationFn: ( id: string ) => connector.undoGalleryEdit!( sessionId, id ),
		onSuccess( restored ) {
			if ( ! restored ) return;
			preview?.reload();
			void client.invalidateQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );
		},
	} );
	const restored = undone || undo.data;
	const message = restored
		? __( 'Original image restored.' )
		: count
		? sprintf(
				/* translators: %d: number of places where the image was updated. */
				_n( 'Updated in %d place.', 'Updated in %d places.', count ),
				count
		  )
		: __( 'Saved to the Media Library.' );
	return (
		<div className={ styles.editStatus }>
			<span role="status">
				{ message }
				{ ! restored && failed && ' ' + __( 'Some uses of the image couldn’t be updated.' ) }
			</span>
			{ ! restored && change && connector.undoGalleryEdit && (
				<Button
					variant="inline-accent"
					size="inline"
					disabled={ disabled }
					loading={ undo.isPending }
					loadingMode="replace"
					loadingAnnouncement={ __( 'Restoring original image' ) }
					onClick={ () => undo.mutate( change.id ) }
				>
					{ __( 'Undo' ) }
				</Button>
			) }
			{ ! restored && ( undo.isError || undo.data === false ) && (
				<span role="alert">
					{ undo.isError
						? __( 'Couldn’t restore the original image. Try again.' )
						: __( 'Couldn’t undo this edit. The site may have changed.' ) }
				</span>
			) }
		</div>
	);
}
