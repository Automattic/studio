import {
	clampQuotaFraction,
	formatQuotaPercentage,
	getAiCreditPools,
	getAiCreditStatus,
	formatFreeAllowanceLeft,
	type StudioAssistantQuota,
} from '@studio/common/lib/studio-assistant-quota';
import { __, _n, sprintf } from '@wordpress/i18n';
// Accounts on the older monthly cap have no credit counts, only usage against the cap.
export function getCreditsLabel( quota: StudioAssistantQuota | null | undefined, locale?: string ) {
	if (
		quota &&
		( quota.allowanceRemaining !== undefined || quota.purchasedRemaining !== undefined )
	) {
		if ( getAiCreditStatus( quota ).state === 'empty' ) {
			return __( 'No WordPress.com AI credits left' );
		}
		const pool = getAiCreditPools( quota ).find( ( pool ) => pool.remaining > 0 );
		if ( ! pool ) {
			return __( 'AI usage unavailable' );
		}
		if ( pool.kind === 'free' && pool.fraction !== null ) {
			return formatFreeAllowanceLeft( pool.fraction, locale );
		}
		const count = new Intl.NumberFormat( locale ).format( pool.remaining );
		return pool.kind === 'free'
			? /* translators: %s: number of free credits remaining. */
			  sprintf( _n( '%s free credit left', '%s free credits left', pool.remaining ), count )
			: /* translators: %s: number of purchased credits remaining. */
			  sprintf(
					_n( '%s purchased credit left', '%s purchased credits left', pool.remaining ),
					count
			  );
	}
	if ( ! quota || quota.costCap <= 0 ) {
		return __( 'AI usage unavailable' );
	}
	return sprintf(
		/* translators: %s: percentage of the AI allowance left. */
		__( '%s of monthly limit left' ),
		formatQuotaPercentage( 1 - clampQuotaFraction( quota.costUsage, quota.costCap ), locale )
	);
}
