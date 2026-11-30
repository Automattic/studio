import { IconButton } from '@studio/ds';
import { PencilIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import styles from './style.module.css';
import type { QueuedPrompt } from '@/data/agent-runs/use-agent-run';

interface QueuedPromptsProps {
	prompts: QueuedPrompt[];
	onRemove: ( id: string ) => void;
	onEdit: ( prompt: QueuedPrompt ) => void;
}

export function QueuedPrompts( { prompts, onRemove, onEdit }: QueuedPromptsProps ) {
	if ( prompts.length === 0 ) {
		return null;
	}
	return (
		<ul className={ styles.root } aria-label={ __( 'Queued messages' ) }>
			{ prompts.map( ( item ) => {
				const attachmentNames = [ ...( item.images ?? [] ), ...( item.files ?? [] ) ]
					.map( ( attachment ) => attachment.name )
					.join( ', ' );
				return (
					<li key={ item.id } className={ styles.item }>
						<div className={ styles.row }>
							<span className={ styles.text }>
								{ ( item.displayMessage ?? item.prompt ) ||
									[ ...( item.images ?? [] ), ...( item.files ?? [] ) ]
										.map( ( file ) => file.name )
										.join( ', ' ) }
							</span>
							<span className={ styles.actions }>
								<IconButton
									variant="muted-ghost"
									size="compact"
									tooltip={ false }
									label={ __( 'Edit queued message' ) }
									icon={ <PencilIcon /> }
									onClick={ () => onEdit( item ) }
								/>
								<IconButton
									variant="muted-ghost"
									size="compact"
									tooltip={ false }
									label={ __( 'Remove queued message' ) }
									icon={ <XIcon /> }
									onClick={ () => onRemove( item.id ) }
								/>
							</span>
						</div>
						{ attachmentNames ? <span>{ attachmentNames }</span> : null }
					</li>
				);
			} ) }
		</ul>
	);
}
