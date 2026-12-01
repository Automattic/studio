import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Skeleton,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useCopyText } from '@/data/host/use-copy-text';
import { useStudioReferral } from '@/data/queries/use-studio-referral';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';
import type { StudioReferral } from '@/data/core';

function shareUrls( inviteUrl: string ) {
	const text = __( 'I build WordPress sites with WordPress Studio. Try it:' );
	return {
		x: `https://x.com/intent/post?text=${ encodeURIComponent( text ) }&url=${ encodeURIComponent(
			inviteUrl
		) }`,
		linkedIn: `https://www.linkedin.com/sharing/share-offsite/?url=${ encodeURIComponent(
			inviteUrl
		) }`,
	};
}

function InviteLink( { referral }: { referral: StudioReferral } ) {
	const connector = useConnector();
	const { copied, copy } = useCopyText( referral.inviteUrl );
	const share = shareUrls( referral.inviteUrl );
	return (
		<>
			<InputGroup>
				<InputGroupInput
					readOnly
					value={ referral.inviteUrl }
					aria-label={ __( 'Your invite link' ) }
					onFocus={ ( event ) => event.currentTarget.select() }
				/>
				<InputGroupAddon align="inline-end">
					<Button variant="accent" onClick={ copy }>
						{ copied ? __( 'Copied' ) : __( 'Copy link' ) }
					</Button>
				</InputGroupAddon>
			</InputGroup>
			<div className={ styles.share }>
				<Button onClick={ () => void connector.openExternalUrl( share.x ) }>
					{ __( 'Share on X' ) }
				</Button>
				<Button onClick={ () => void connector.openExternalUrl( share.linkedIn ) }>
					{ __( 'Share on LinkedIn' ) }
				</Button>
			</div>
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
	return <p className={ styles.progress }>{ items.join( ' · ' ) }</p>;
}

// "Share WordPress Studio with a friend": the signed-in user's invite link (STU-2754).
export function InviteDialog( {
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	const locale = useUserLocale();
	const referral = useStudioReferral( { enabled: open } );
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="compact" showCloseButton={ false }>
				<DialogHeader>
					<DialogTitle>{ __( 'Share WordPress Studio with a friend' ) }</DialogTitle>
				</DialogHeader>
				<DialogDescription className={ styles.body } render={ <div /> }>
					{ referral.data ? (
						<>
							<p>
								{ sprintf(
									/* translators: %s: AI credits earned per invite (e.g. 50,000). */
									__(
										'Get %s AI credits for each friend who joins with your link and makes their first purchase on WordPress.com.'
									),
									new Intl.NumberFormat( locale ).format( referral.data.rewardAmount )
								) }
							</p>
							<InviteLink referral={ referral.data } />
							<InviteProgress referral={ referral.data } locale={ locale } />
							<p className={ styles.terms }>
								{ sprintf(
									/* translators: %d: most friends who can earn the inviter a reward. */
									__(
										'Credits arrive once the purchase can no longer be refunded, for up to %d friends.'
									),
									referral.data.maxRewards
								) }
							</p>
						</>
					) : referral.isError ? (
						<div className={ styles.error }>
							<p role="alert">{ __( 'Your invite link couldn’t be loaded.' ) }</p>
							<Button onClick={ () => void referral.refetch() }>{ __( 'Try again' ) }</Button>
						</div>
					) : (
						<div aria-busy="true" aria-label={ __( 'Loading your invite link' ) }>
							<Skeleton className={ styles.skeletonText } />
							<Skeleton className={ styles.skeletonField } />
						</div>
					) }
				</DialogDescription>
				<DialogFooter>
					<DialogClose render={ <Button /> }>{ __( 'Close' ) }</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
