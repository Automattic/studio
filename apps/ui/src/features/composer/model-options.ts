import {
	clampQuotaFraction,
	formatQuotaPercentage,
	getAiCreditPools,
	getAiCreditStatus,
	formatFreeAllowanceLeft,
	type StudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { __, _n, sprintf } from '@wordpress/i18n';
import type { AiModelId } from '@/data/core';

export function getModelDescription( id: AiModelId ): string {
	switch ( id ) {
		case 'fast':
			return __( 'Quick fixes and questions' );
		case 'balanced':
		case 'claude-sonnet-5-5':
			return __( 'Build features, style pages, and fix bugs' );
		case 'strong':
		case 'claude-opus-5-5':
			return __( 'Plan complex builds and solve harder problems' );
		default:
			return '';
	}
}

// Accounts on the older monthly cap have no credit counts, only usage against the cap.
export function getCreditsLabel( quota: StudioAssistantQuota | null | undefined, locale?: string ) {
	if (
		quota &&
		( quota.allowanceRemaining !== undefined || quota.purchasedRemaining !== undefined )
	) {
		if ( getAiCreditStatus( quota ).state === 'empty' ) {
			return { hasCredits: true, label: __( 'No WordPress.com AI credits left' ) };
		}
		const pool = getAiCreditPools( quota ).find( ( pool ) => pool.remaining > 0 );
		if ( ! pool ) {
			return { hasCredits: true, label: __( 'AI usage unavailable' ) };
		}
		if ( pool.kind === 'free' && pool.fraction !== null ) {
			return { hasCredits: true, label: formatFreeAllowanceLeft( pool.fraction, locale ) };
		}
		const count = new Intl.NumberFormat( locale ).format( pool.remaining );
		const label =
			pool.kind === 'free'
				? /* translators: %s: number of free credits remaining. */
				  sprintf( _n( '%s free credit left', '%s free credits left', pool.remaining ), count )
				: /* translators: %s: number of purchased credits remaining. */
				  sprintf(
						_n( '%s purchased credit left', '%s purchased credits left', pool.remaining ),
						count
				  );
		return { hasCredits: true, label };
	}
	if ( ! quota || quota.costCap <= 0 ) {
		return { hasCredits: false, label: __( 'AI usage unavailable' ) };
	}
	return {
		hasCredits: false,
		label: sprintf(
			/* translators: %s: percentage of the AI allowance left. */
			__( '%s of monthly limit left' ),
			formatQuotaPercentage( 1 - clampQuotaFraction( quota.costUsage, quota.costCap ), locale )
		),
	};
}
