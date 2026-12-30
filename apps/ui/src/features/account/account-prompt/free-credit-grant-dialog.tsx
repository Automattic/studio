import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { AccountPromptArtwork } from './index';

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
	const description = sprintf(
		_n(
			/* translators: %s: the number of free AI credits added to the account. */
			'We added %s free AI credit to your account.',
			'We added %s free AI credits to your account.',
			amount
		),
		new Intl.NumberFormat( locale ).format( amount )
	);

	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="illustrated">
				<DialogHeader illustration={ <AccountPromptArtwork showStudioIcon={ false } /> }>
					<DialogTitle>{ __( 'AI credits added' ) }</DialogTitle>
					<DialogDescription>{ description }</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose render={ <Button variant="accent" size="xl" /> }>
						{ __( 'Start building' ) }
					</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
