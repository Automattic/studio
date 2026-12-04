import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useActivePersistentMessages } from '@/data/queries/use-app-messages';
import { AddAiCreditsButton } from '@/features/credits';
import { NoticeCard } from '@/features/notifications/notice-card';
import styles from './style.module.css';

export function AppMessageCards( { className }: { className?: string } ) {
	const { messages, dismiss } = useActivePersistentMessages();

	if ( ! messages.length ) {
		return null;
	}

	return (
		<div className={ clsx( styles.stack, className ) }>
			{ messages.map( ( message ) => (
				<div key={ message.id } className={ styles.cell }>
					<NoticeCard
						notice={ { ...message, source: 'studio' } }
						action={
							message.purchaseCta ? (
								<AddAiCreditsButton variant="neutral">{ __( 'Add credits' ) }</AddAiCreditsButton>
							) : message.action ? (
								<Button variant="neutral" onClick={ message.action.onClick }>
									{ message.action.label }
								</Button>
							) : undefined
						}
						onDismiss={ () => dismiss( message ) }
					/>
				</div>
			) ) }
		</div>
	);
}
