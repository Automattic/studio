import { __, sprintf } from '@wordpress/i18n';
import styles from './style.module.css';

export function QuestionProgress( { current, total }: { current: number; total: number } ) {
	return (
		<span className={ styles.progress } role="status">
			{ sprintf(
				/* translators: 1: current question, 2: batch size. */
				__( 'Question %1$d of %2$d' ),
				current,
				total
			) }
		</span>
	);
}
