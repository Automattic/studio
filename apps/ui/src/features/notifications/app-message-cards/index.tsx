import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState } from 'react';
import type { Notice } from '@/data/app-messages';
import { useActivePersistentMessages } from '@/data/queries/use-app-messages';
import { useStudioAssistantTopUpPricing } from '@/data/queries/use-top-up-pricing';
import { AiCreditsPurchaseDialog, useOpenAiCreditsCheckout } from '@/features/credits';
import { NoticeCard } from '@/features/notifications/notice-card';
import styles from './style.module.css';

function CreditsNotice( { notice, onDismiss }: { notice: Notice; onDismiss: () => void } ) {
	const { data: pricing } = useStudioAssistantTopUpPricing();
	const openCheckout = useOpenAiCreditsCheckout();
	const [ dialogOpen, setDialogOpen ] = useState( false );
	const addCredits = () => {
		if ( pricing?.options.length ) {
			setDialogOpen( true );
		} else {
			openCheckout();
		}
	};

	return (
		<>
			<NoticeCard
				notice={ { ...notice, action: { label: __( 'Add credits' ), onClick: addCredits } } }
				onDismiss={ onDismiss }
			/>
			<AiCreditsPurchaseDialog open={ dialogOpen } onOpenChange={ setDialogOpen } />
		</>
	);
}

export function AppMessageCards( { className }: { className?: string } ) {
	const { messages, dismiss } = useActivePersistentMessages();

	if ( ! messages.length ) {
		return null;
	}

	return (
		<div className={ clsx( styles.stack, className ) }>
			{ messages.map( ( message ) => {
				const { action, ...content } = message;
				const notice = { ...content, source: 'studio' as const };
				const onDismiss = () => dismiss( message );
				return (
					<div key={ message.id } className={ styles.cell }>
						{ action === 'add-credits' ? (
							<CreditsNotice notice={ notice } onDismiss={ onDismiss } />
						) : (
							<NoticeCard notice={ { ...notice, action } } onDismiss={ onDismiss } />
						) }
					</div>
				);
			} ) }
		</div>
	);
}
