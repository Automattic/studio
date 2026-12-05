import {
	Button,
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	Input,
	Skeleton,
	VisuallyHidden,
} from '@studio/ds';
import { CheckIcon, DuplicateIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { Link2Icon, UserRoundIcon } from 'lucide-react';
import { useId } from 'react';
import { useCopyText } from '@/data/host/use-copy-text';
import { useStudioReferral } from '@/data/queries/use-studio-referral';
import { useUserLocale } from '@/data/queries/use-user-locale';
import promptStyles from '../account-prompt/style.module.css';
import styles from './style.module.css';
import type { StudioReferral } from '@/data/core';
import type { RefObject } from 'react';

function InviteIllustration() {
	return (
		<div className={ promptStyles.illustration } aria-hidden="true">
			<div className={ styles.illustration }>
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
		</div>
	);
}

function InviteDetails( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	const { copied, copy } = useCopyText( referral.inviteUrl );
	return (
		<div className={ clsx( promptStyles.actions, styles.details ) }>
			<InviteProgress referral={ referral } locale={ locale } />
			<Input
				className={ styles.inviteLink }
				readOnly
				value={ referral.inviteUrl }
				aria-label={ __( 'Your invite link' ) }
				onFocus={ ( event ) => event.currentTarget.select() }
			/>
			<Button variant="accent" size="xl" onClick={ copy }>
				{ copied ? <CheckIcon /> : <DuplicateIcon /> }
				{ __( 'Copy link' ) }
			</Button>
			<VisuallyHidden role="status">{ copied ? __( 'Copied' ) : '' }</VisuallyHidden>
		</div>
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
	const descriptionId = useId();
	const locale = useUserLocale();
	const referral = useStudioReferral( { enabled: open } );
	const title = __( 'Invite a friend' );

	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent
				className={ promptStyles.dialog }
				aria-describedby={ referral.data ? descriptionId : undefined }
				finalFocus={ finalFocus }
			>
				<DialogHeader>
					<VisuallyHidden>
						<DialogTitle>{ title }</DialogTitle>
					</VisuallyHidden>
				</DialogHeader>
				<div className={ clsx( promptStyles.body, promptStyles.flush ) }>
					<InviteIllustration />
					<h2 className={ promptStyles.title }>{ title }</h2>
					{ referral.data ? (
						<>
							<p id={ descriptionId } className={ promptStyles.description }>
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
							</p>
							<InviteDetails referral={ referral.data } locale={ locale } />
						</>
					) : referral.isPending ? (
						<div
							className={ clsx( promptStyles.actions, styles.details ) }
							role="status"
							aria-label={ __( 'Loading your invite link' ) }
						>
							<Skeleton className={ styles.skeletonText } />
							<Skeleton className={ styles.skeletonField } />
						</div>
					) : (
						<p role="alert" className={ promptStyles.error }>
							{ __( 'Your invite link couldn’t be loaded.' ) }
						</p>
					) }
				</div>
			</DialogContent>
		</Dialog>
	);
}
