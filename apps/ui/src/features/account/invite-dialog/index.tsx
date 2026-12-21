import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Skeleton,
	VisuallyHidden,
} from '@studio/ds';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { CheckIcon, DuplicateIcon, ExternalLinkIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { GiftIcon } from 'lucide-react';
import { useConnector } from '@/data/core';
import { useCopyText } from '@/data/host/use-copy-text';
import { useStudioReferral } from '@/data/queries/use-studio-referral';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';
import type { Connector, StudioReferral } from '@/data/core';
import type { RefObject } from 'react';

function trackInviteShare( connector: Pick< Connector, 'trackEvent' >, method: 'copy' | 'x' ) {
	void connector
		.trackEvent( TRACKS_EVENTS.INVITE_LINK_SHARED, { method } )
		.catch( () => undefined );
}

function InviteDetails( { referral, locale }: { referral: StudioReferral; locale?: string } ) {
	const connector = useConnector();
	const { copied, copy: copyText } = useCopyText( referral.inviteUrl );
	const copy = () => {
		trackInviteShare( connector, 'copy' );
		void copyText();
	};
	const CopyIcon = copied ? CheckIcon : DuplicateIcon;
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
					<IconButton
						size="compact"
						icon={ <CopyIcon /> }
						label={ __( 'Copy invite link' ) }
						tooltipLabel={ copied ? __( 'Copied' ) : undefined }
						onClick={ copy }
					/>
				</InputGroupAddon>
			</InputGroup>
			<InviteProgress referral={ referral } locale={ locale } />
			<DialogFooter>
				<InviteShareButton inviteUrl={ referral.inviteUrl } />
				<Button variant="neutral" onClick={ copy }>
					<CopyIcon data-icon="inline-start" />
					{ __( 'Copy link' ) }
				</Button>
			</DialogFooter>
			<VisuallyHidden role="status">{ copied ? __( 'Copied' ) : '' }</VisuallyHidden>
		</>
	);
}

function InviteShareButton( { inviteUrl }: { inviteUrl: string } ) {
	const connector = useConnector();
	const href = `https://x.com/intent/tweet?${ new URLSearchParams( {
		text: __( 'Build WordPress sites locally with WordPress Studio.' ),
		url: inviteUrl,
	} ) }`;

	return (
		<Button
			variant="outline"
			onClick={ () => {
				trackInviteShare( connector, 'x' );
				void connector.openExternalUrl( href );
			} }
		>
			{ __( 'Share on X' ) }
			<ExternalLinkIcon data-icon="inline-end" aria-hidden="true" />
		</Button>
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
						<span>{ label }</span>
						<span className={ styles.progressValue }>{ number.format( value ) }</span>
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
			<DialogContent layout="compact" finalFocus={ finalFocus }>
				<DialogHeader>
					<DialogTitle className={ styles.title }>
						<GiftIcon size={ 16 } aria-hidden="true" />
						{ __( 'Invite a friend' ) }
					</DialogTitle>
					{ referral.data && (
						<DialogDescription>
							{ sprintf(
								/* translators: %s: AI credits earned per invite (e.g. 50,000). */
								__(
									'Earn %s AI credits when a friend joins via your link and makes a first WordPress.com purchase.'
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
