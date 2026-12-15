import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { findAiModel } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useRef } from 'react';
import { useConfirmOnEnter } from '@/lib/keyboard';
import styles from './style.module.css';
import type { AiModelId } from '@/data/core';

export function FamilySwitchConfirmDialog( {
	pendingModel,
	inFlight,
	onCancel,
	onConfirm,
}: {
	pendingModel: AiModelId | null;
	inFlight: boolean;
	onCancel: () => void;
	onConfirm: () => void;
} ) {
	const confirmLabel = __( 'Start new chat' );
	const handleKeyDown = useConfirmOnEnter( confirmLabel );
	const cancelRef = useRef< HTMLButtonElement >( null );

	return (
		<Dialog open={ pendingModel !== null } onOpenChange={ ( next ) => ! next && onCancel() }>
			<DialogContent layout="compact" initialFocus={ cancelRef } onKeyDown={ handleKeyDown }>
				<DialogHeader>
					<DialogTitle>
						{ pendingModel
							? sprintf(
									/* translators: %s is the selected model name. */
									__( 'Start a new chat with %s?' ),
									findAiModel( pendingModel )?.model.label() ?? pendingModel
							  )
							: __( 'Start a new chat?' ) }
					</DialogTitle>
					<DialogDescription className={ styles.dialogDescription }>
						{ __( 'Earlier messages stay in this chat. You can come back to it anytime.' ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose ref={ cancelRef } disabled={ inFlight } render={ <Button /> }>
						{ __( 'Cancel' ) }
					</DialogClose>
					<Button
						variant="neutral"
						loadingMode="replace"
						loading={ inFlight }
						loadingAnnouncement={ __( 'Starting new chat' ) }
						onClick={ onConfirm }
					>
						{ confirmLabel }
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
