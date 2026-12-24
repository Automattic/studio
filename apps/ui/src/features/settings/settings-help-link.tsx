import { __ } from '@wordpress/i18n';
import { LearnMoreLink } from '@/features/onboarding';
import styles from './settings-help-link.module.css';
import type { ComponentProps } from 'react';

export function SettingsHelpLink( {
	label = __( 'Learn more' ),
	...props
}: ComponentProps< typeof LearnMoreLink > ) {
	return <LearnMoreLink { ...props } label={ label } className={ styles.link } />;
}
