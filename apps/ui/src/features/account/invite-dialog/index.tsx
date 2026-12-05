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
import { __, sprintf } from '@wordpress/i18n';
import { Link2Icon, UserRoundIcon } from 'lucide-react';
import { useCopyText } from '@/data/host/use-copy-text';
import { useStudioReferral } from '@/data/queries/use-studio-referral';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';
import type { StudioReferral } from '@/data/core';
import type { RefObject } from 'react';

function InviteIllustration() {
	return (
		<div className={ styles.illustration } aria-hidden="true">
			<div className={ styles.profileStart }>
				<UserRoundIcon className={ styles.avatar } />
				<span className={ styles.profileLines } />
			</div>
			<div className={ styles.profileEnd }>
				<UserRoundIcon className={ styles.avatar } />
				<span className={ styles.profileLines } />
			</div>
			<div className={ styles.linkBadge }>
				<Link2Icon />
			</div>
		</div>
	);
}

function InviteDetails( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	const { copied, copy } = useCopyText( referral.inviteUrl );
	return (
		<>
			<InviteProgress referral={ referral } locale={ locale } />
			<div className={ styles.inviteLink }>
				<Input
					readOnly
					value={ referral.inviteUrl }
					aria-label={ __( 'Your invite link' ) }
					onFocus={ ( event ) => event.currentTarget.select() }
				/>
				<DialogFooter>
					<Button variant="accent" size="xl" className={ styles.copyButton } onClick={ copy }>
						{ copied ? <CheckIcon /> : <DuplicateIcon /> }
						{ __( 'Copy link' ) }
					</Button>
				</DialogFooter>
			</div>
			<VisuallyHidden role="status">{ copied ? __( 'Copied' ) : '' }</VisuallyHidden>
		</>
	);
}

function InviteProgress( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	if ( referral.joined === 0 ) {
		return null;
	}

	const number = new Intl.NumberFormat( locale );
	const metrics = [
		{ label: __( 'Friends joined' ), value: referral.joined },
		{ label: __( 'Pending rewards' ), value: referral.pending },
		{ label: __( 'AI credits earned' ), value: referral.earned },
	];

	return (
		<ul role="list" className={ styles.progress }>
			{ metrics
				.filter( ( { value } ) => value > 0 )
				.map( ( { label, value } ) => (
					<li key={ label }>
						<strong>{ number.format( value ) }</strong>
						<span>{ label }</span>
					</li>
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
			<DialogContent className={ styles.dialog } finalFocus={ finalFocus }>
				<DialogHeader className={ styles.header }>
					<InviteIllustration />
					<DialogTitle className={ styles.title }>{ __( 'Invite a friend' ) }</DialogTitle>
					{ referral.data && (
						<DialogDescription>
							{ sprintf(
								/* translators: %s: AI credits earned per invite (e.g. 50,000). */
								__(
									'Earn %s AI credits when a friend joins via your link and makes a first WordPress.com purchase.'
								),
								new Intl.NumberFormat( locale ).format( referral.data.rewardAmount )
							) }{ ' ' }
							<span className={ styles.rewardTiming }>
								{ __( 'Credits arrive after the refund period.' ) }
							</span>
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
					<p role="alert" className={ styles.error }>
						{ __( 'Your invite link couldn’t be loaded.' ) }
					</p>
				) }
			</DialogContent>
		</Dialog>
	);
}
