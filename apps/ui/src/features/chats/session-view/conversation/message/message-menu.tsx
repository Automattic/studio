import { IconButton, Menu } from '@studio/ds';
import { BranchIcon, EllipsisVerticalIcon, ReplyIcon, RotateCcwIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints } from '@/data/queries/use-checkpoints';
import { useSites } from '@/data/queries/use-sites';
import { CopyButton } from '@/features/chats/copy-button';
import { RestoreCheckpointDialog } from '@/features/checkpoints';
import styles from './style.module.css';

export type MessageMenuProps = {
	onBranch?: () => void;
	checkpoint?: { siteId: string; id: string };
};

type ActionProps = MessageMenuProps & {
	text?: string;
	compact?: boolean;
	onReply?: () => void;
	threadAction?: { open: boolean; inMenu?: boolean; run: () => void };
};

export function MessageActions( props: ActionProps ) {
	return props.checkpoint ? <CheckpointActions { ...props } /> : <ActionButtons { ...props } />;
}

function CheckpointActions( { checkpoint, ...props }: ActionProps ) {
	const { data: checkpoints } = useCheckpoints( checkpoint?.siteId );
	const { data: sites } = useSites();
	const [ open, setOpen ] = useState( false );
	const site =
		checkpoint && checkpoints?.some( ( { id } ) => id === checkpoint.id )
			? sites?.find( ( candidate ) => candidate.id === checkpoint.siteId )
			: undefined;
	return (
		<>
			<ActionButtons { ...props } onRestore={ site ? () => setOpen( true ) : undefined } />
			{ site && checkpoint && (
				<RestoreCheckpointDialog
					open={ open }
					site={ site }
					checkpointId={ checkpoint.id }
					fromChat
					onClose={ () => setOpen( false ) }
				/>
			) }
		</>
	);
}

function ActionButtons( {
	text,
	compact,
	onReply,
	onBranch,
	onRestore,
	threadAction,
}: ActionProps & { onRestore?: () => void } ) {
	const actions = [];
	if ( onReply ) {
		actions.push( {
			label: __( 'Reply' ),
			icon: <ReplyIcon className={ styles.replyIcon } />,
			onClick: onReply,
		} );
	}
	if ( threadAction ) {
		actions.push( {
			label: threadAction.open ? __( 'Open thread' ) : __( 'Reply in thread' ),
			icon: <ReplyIcon className={ styles.replyIcon } />,
			onClick: threadAction.run,
		} );
	}
	if ( onBranch ) {
		actions.push( {
			label: __( 'Branch in new chat' ),
			tooltipLabel: __( 'Branch' ),
			icon: <BranchIcon />,
			onClick: onBranch,
		} );
	}
	if ( onRestore ) {
		actions.push( {
			label: __( 'Restore checkpoint…' ),
			tooltipLabel: __( 'Restore' ),
			icon: <RotateCcwIcon />,
			onClick: onRestore,
		} );
	}
	if ( ! text && ! actions.length ) return null;

	let inlineCount = onReply || threadAction ? 1 : 0;
	if ( compact ) {
		const slots = text ? 1 : 2;
		inlineCount = actions.length > slots ? slots - 1 : actions.length;
	}
	const thread = threadAction?.inMenu ? actions[ onReply ? 1 : 0 ] : undefined;
	const inline = thread ? [ thread ] : actions.slice( 0, inlineCount );
	const overflow = thread ? actions : actions.slice( inlineCount );
	return (
		<div className={ styles.messageActions }>
			{ text && (
				<CopyButton
					size="sm"
					keepTooltipOpenOnCopy={ false }
					text={ text }
					label={ __( 'Copy message' ) }
					tooltipLabel={ __( 'Copy' ) }
				/>
			) }
			{ inline.map( ( action ) => (
				<IconButton key={ action.label } size="sm" variant="muted-ghost" { ...action } />
			) ) }
			{ overflow.length > 0 && (
				<Menu.Root>
					<Menu.Trigger
						render={
							<IconButton
								size="sm"
								variant="muted-ghost"
								icon={ <EllipsisVerticalIcon /> }
								label={ __( 'Message actions' ) }
								tooltipLabel={ __( 'More' ) }
							/>
						}
					/>
					<Menu.Popup>
						{ overflow.map( ( action ) => (
							<Menu.Item key={ action.label } onClick={ action.onClick }>
								{ action.icon }
								{ action.label }
							</Menu.Item>
						) ) }
					</Menu.Popup>
				</Menu.Root>
			) }
		</div>
	);
}
