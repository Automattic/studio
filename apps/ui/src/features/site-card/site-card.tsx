import { FieldGroup } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { RelativeTime } from './relative-time';
import { SiteIdentity } from './site-identity';
import styles from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';

export function SiteCard( {
	className,
	description,
	actions,
	updatedAt,
	active = true,
	...identity
}: ComponentProps< typeof SiteIdentity > & {
	className?: string;
	actions?: ReactNode;
	updatedAt?: string | number | null;
	active?: boolean;
} ) {
	return (
		<FieldGroup variant="settings" className={ clsx( styles.card, className ) }>
			<div className={ styles.row }>
				<SiteIdentity
					{ ...identity }
					description={
						updatedAt ? (
							<RelativeTime
								timestamp={ updatedAt }
								active={ active }
								compact
								/* translators: %s: relative time since the site was updated. */
								formatLabel={ ( time ) => sprintf( __( 'Updated %s' ), time ) }
							/>
						) : (
							description
						)
					}
				/>
				{ actions }
			</div>
		</FieldGroup>
	);
}
