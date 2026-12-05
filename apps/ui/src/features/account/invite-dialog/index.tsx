import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Input,
	Skeleton,
	VisuallyHidden,
} from '@studio/ds';
import { CheckIcon, DuplicateIcon } from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useCopyText } from '@/data/host/use-copy-text';
import { useStudioReferral } from '@/data/queries/use-studio-referral';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';
import type { StudioReferral } from '@/data/core';
import type { RefObject } from 'react';

function InviteDetails( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	const { copied, copy } = useCopyText( referral.inviteUrl );
	return (
		<>
			<Input
				readOnly
				value={ referral.inviteUrl }
				aria-label={ __( 'Your invite link' ) }
				onFocus={ ( event ) => event.currentTarget.select() }
			/>
			<InviteProgress referral={ referral } locale={ locale } />
			<DialogFooter>
				<Button variant="accent" onClick={ copy }>
					{ copied ? <CheckIcon /> : <DuplicateIcon /> }
					{ __( 'Copy link' ) }
				</Button>
			</DialogFooter>
			<VisuallyHidden role="status">{ copied ? __( 'Copied' ) : '' }</VisuallyHidden>
		</>
	);
}

function InviteProgress( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	if ( referral.joined === 0 ) {
		return null;
	}
	const items: string[] = [
		sprintf(
			/* translators: %d: number of friends who created an account with the invite link. */
			_n( '%d friend joined', '%d friends joined', referral.joined ),
			referral.joined
		),
	];
	if ( referral.pending > 0 ) {
		items.push(
			sprintf(
				/* translators: %d: number of rewards waiting for a purchase's refund window to pass. */
				_n( '%d reward on its way', '%d rewards on their way', referral.pending ),
				referral.pending
			)
		);
	}
	if ( referral.earned > 0 ) {
		items.push(
			sprintf(
				/* translators: %s: AI credits earned from invites (e.g. 50,000). */
				__( '%s AI credits earned' ),
				new Intl.NumberFormat( locale ).format( referral.earned )
			)
		);
	}
	return (
		<ul className={ styles.progress }>
			{ items.map( ( item ) => (
				<li key={ item }>{ item }</li>
			) ) }
		</ul>
	);
}

export function InviteDialog( {
	open,
	onOpenChange,
	finalFocus,
}: {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	finalFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const locale = useUserLocale();
	const referral = useStudioReferral( { enabled: open } );
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="compact" finalFocus={ finalFocus }>
				<DialogHeader>
					<DialogTitle>{ __( 'Invite a friend' ) }</DialogTitle>
					{ referral.data && (
						<DialogDescription>
							{ sprintf(
								/* translators: %s: AI credits earned per invite (e.g. 50,000). */
								__(
									'Earn %s AI credits when a friend joins with your link and makes their first purchase on WordPress.com.'
								),
								new Intl.NumberFormat( locale ).format( referral.data.rewardAmount )
							) }{ ' ' }
							{ __( 'Credits arrive after the refund period.' ) }
						</DialogDescription>
					) }
				</DialogHeader>
				{ referral.data ? (
					<InviteDetails referral={ referral.data } locale={ locale } />
				) : referral.isPending ? (
					<div role="status" aria-label={ __( 'Loading your invite link' ) }>
						<Skeleton className={ styles.skeletonText } />
						<Skeleton className={ styles.skeletonField } />
					</div>
				) : (
					<p role="alert">{ __( 'Your invite link couldn’t be loaded.' ) }</p>
				) }
			</DialogContent>
		</Dialog>
	);
}
