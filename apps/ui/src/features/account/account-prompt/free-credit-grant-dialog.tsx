import { Button, DialogClose } from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { IllustratedDialog, IllustratedPrompt } from './illustrated-dialog';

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
		<IllustratedDialog open={ open } onOpenChange={ onOpenChange } title={ title }>
			{ ( descriptionId ) => (
				<IllustratedPrompt
					title={ title }
					description={ __( 'Use them to build and edit sites in WordPress Studio.' ) }
					descriptionId={ descriptionId }
					showStudioIcon={ false }
					flush
				>
					<DialogClose render={ <Button variant="accent" size="xl" /> }>
						{ __( 'Continue' ) }
					</DialogClose>
				</IllustratedPrompt>
			) }
		</IllustratedDialog>
	);
}
