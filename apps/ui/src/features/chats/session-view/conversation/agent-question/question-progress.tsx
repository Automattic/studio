import { IconButton } from '@studio/ds';
import { ChevronLeftIcon, ChevronRightIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';

export function QuestionProgress( {
	current,
	total,
	onBack,
	onNext,
}: {
	current: number;
	total: number;
	onBack?: () => void;
	onNext?: () => void;
} ) {
	return (
		<div className={ styles.progress }>
			<IconButton
				variant="muted-ghost"
				label={ __( 'Back' ) }
				icon={ <ChevronLeftIcon /> }
				disabled={ ! onBack }
				onClick={ onBack }
			/>
			<span role="status" aria-atomic="true">
				{ sprintf(
					/* translators: 1: current question, 2: number of questions. */
					__( '%1$d of %2$d' ),
					current,
					total
				) }
			</span>
			<IconButton
				variant="muted-ghost"
				label={ __( 'Next' ) }
				icon={ <ChevronRightIcon /> }
				disabled={ ! onNext }
				onClick={ onNext }
			/>
		</div>
	);
}
