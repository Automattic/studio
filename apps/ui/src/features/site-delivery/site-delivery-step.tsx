import { ChevronLeftIcon } from '@studio/ds/icons';
import { Popover, IconButton } from '@studio/ds';
import { __ } from '@wordpress/i18n';

import styles from './site-delivery-step.module.css';
import type { ReactNode, Ref } from 'react';

export function SiteDeliveryStep( {
	title,
	titleClassName,
	onBack,
	disabled,
	backButton,
	section,
	children,
}: {
	title: string;
	titleClassName?: string;
	onBack?: () => void;
	disabled?: boolean;
	backButton?: Ref< HTMLButtonElement >;
	section?: Ref< HTMLElement >;
	children: ReactNode;
} ) {
	return (
		<section className={ styles.step } ref={ section }>
			{ onBack && (
				<header className={ styles.header }>
					<IconButton
						ref={ backButton }
						label={ __( 'Back' ) }
						variant="outline"
						icon={ <ChevronLeftIcon /> }
						tooltip={ false }
						focusableWhenDisabled={ false }
						disabled={ disabled }
						onClick={ onBack }
					/>
					<Popover.Title className={ titleClassName }>{ title }</Popover.Title>
				</header>
			) }
			<div className={ styles.body }>{ children }</div>
		</section>
	);
}
