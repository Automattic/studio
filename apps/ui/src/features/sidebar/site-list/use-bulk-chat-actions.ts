import { __, _n, sprintf } from '@wordpress/i18n';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { errorMessage, toast } from '@/data/app-messages';
import { useUpdateSessionMetadata } from '@/data/queries/use-sessions';
import { useArchiveConfirmation, useLeaveArchivedChat } from '@/features/chats';
import type { AiSessionSummary } from '@/data/core';

export function useBulkChatActions(
	chatIds: string[],
	chats: AiSessionSummary[],
	selection?: { deselect: ( ids: string[] ) => void; reselect: ( ids: string[] ) => void }
) {
	const { mutateAsync } = useUpdateSessionMetadata();
	const leaveArchivedChat = useLeaveArchivedChat();
	const requestArchive = useArchiveConfirmation();
	const archiveBlocked = useSessionsBusy( chatIds );

	const updateChats = async ( patch: { archived?: boolean; unread?: boolean } ) => {
		selection?.deselect( chatIds );
		const results = await Promise.allSettled(
			chatIds.map( ( sessionId ) => mutateAsync( { sessionId, patch } ) )
		);
		const updated = chatIds.filter( ( _, index ) => results[ index ].status === 'fulfilled' );
		const errors = results.flatMap( ( result ) =>
			result.status === 'rejected' ? [ errorMessage( result.reason ) ] : []
		);
		selection?.reselect( chatIds.filter( ( _, index ) => results[ index ].status === 'rejected' ) );
		const undo =
			patch.archived && updated.length
				? {
						label: __( 'Undo' ),
						onClick: () =>
							Promise.all(
								updated.map( ( sessionId ) =>
									mutateAsync( { sessionId, patch: { archived: false } } )
								)
							),
				  }
				: undefined;
		if ( errors.length ) {
			toast.error(
				sprintf(
					/* translators: 1: number of chats that failed to update, 2: total chats. */
					_n( 'Couldn’t update the chat', 'Couldn’t update %1$d of %2$d chats', chatIds.length ),
					errors.length,
					chatIds.length
				),
				{
					description:
						new Set( errors ).size === 1
							? errors[ 0 ]
							: selection &&
							  __( 'The affected chats are still selected. Try updating them again.' ),
					action: undo,
				}
			);
		} else if ( undo ) {
			toast.success( _n( 'Archived chat', 'Archived chats', updated.length ), {
				icon: 'archive',
				action: undo,
				durationMs: 10_000,
			} );
		}
		if ( patch.archived ) {
			leaveArchivedChat( chats.filter( ( session ) => updated.includes( session.id ) ) );
		}
	};

	return {
		updateChats,
		archiveBlocked,
		archiveLabel: sprintf(
			/* translators: %d: number of chats to archive. */
			_n( 'Archive %d chat', 'Archive %d chats', chatIds.length ),
			chatIds.length
		),
		archive: () =>
			requestArchive( { sessionIds: chatIds, archive: () => updateChats( { archived: true } ) } ),
	};
}
