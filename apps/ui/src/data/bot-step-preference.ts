import { __ } from '@wordpress/i18n';
import type { BotStepMode } from '@studio/common/lib/user-settings/preferences';

export const botStepLabel = () => __( 'Show bot steps' );
export const botStepOptions = (): { value: BotStepMode; label: string }[] => [
	{ value: 'never', label: __( 'Never' ) },
	{ value: 'summary', label: __( 'Summary' ) },
	{ value: 'always', label: __( 'Always' ) },
];
