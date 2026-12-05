import {
	clampQuotaFraction,
	formatQuotaPercentage,
	getAiCreditPools,
	getAiCreditStatus,
	formatCreditPercentage,
	type StudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { __, sprintf } from '@wordpress/i18n';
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
		const labels = getAiCreditPools( quota )
			.filter( ( pool ) => pool.remaining > 0 )
			.map( ( pool ) => {
				if ( pool.fraction === null ) {
					const count = new Intl.NumberFormat( locale ).format( pool.remaining );
					return pool.kind === 'free'
						? /* translators: %s: number of free credits remaining. */
						  sprintf( __( '%s free credits left' ), count )
						: /* translators: %s: number of purchased credits remaining. */
						  sprintf( __( '%s purchased credits left' ), count );
				}
				const percent = formatCreditPercentage( pool.fraction, locale );
				return pool.kind === 'free'
					? /* translators: %s: percentage of the one-time free allowance remaining. */
					  sprintf( __( '%s of free allowance left' ), percent )
					: /* translators: %s: percentage of purchased credits remaining. */
					  sprintf( __( '%s of purchased credits left' ), percent );
			} );
		return { hasCredits: true, label: labels.join( ' · ' ) || __( 'AI usage unavailable' ) };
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
