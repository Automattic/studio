import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useUserLocale } from '@/data/queries/use-user-locale';
import grantStyles from './free-credit-grant-dialog.module.css';
import { AccountPromptArtwork } from './index';
import styles from './style.module.css';

export function FreeCreditGrantDialog( {
	amount,
	open,
	onOpenChange,
}: {
	amount: number;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	const locale = useUserLocale();
	const title = sprintf(
		/* translators: %s: the number of free AI credits added to the account. */
		_n( 'You got %s free AI credit', 'You got %s free AI credits', amount ),
		new Intl.NumberFormat( locale ).format( amount )
	);

	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent className={ styles.dialog }>
				<DialogHeader />
				<div className={ clsx( styles.body, styles.flush ) }>
					<AccountPromptArtwork showStudioIcon={ false } />
					<DialogTitle className={ styles.title }>{ title }</DialogTitle>
					<DialogDescription className={ styles.description }>
						{ __( 'Use them to build and edit sites in WordPress Studio.' ) }
					</DialogDescription>
					<div className={ clsx( styles.actions, grantStyles.actions ) }>
						<DialogClose render={ <Button variant="accent" size="xl" /> }>
							{ __( 'Continue' ) }
						</DialogClose>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
