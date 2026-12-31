import {
	formatFreeAllowanceLeft,
	getAiCreditPools,
	getAiCreditStatus,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { IconButton, Menu } from '@studio/ds';
import {
	ChangelogIcon,
	CreditIcon,
	ExternalLinkIcon,
	LoginIcon,
	LogoutIcon,
	SettingsIcon,
} from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { GiftIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useAgenticFeatures } from '@/data/queries/use-agentic-features';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useAuthUser, useWordPressAccountAction } from '@/data/queries/use-auth-user';
import { getSections } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { LogoutDialog } from '@/features/account/logout-dialog';
import { Gravatar } from '@/features/account/gravatar';
import { InviteDialog } from '@/features/account/invite-dialog';
import { AppUpdateButton } from '@/features/notifications';
import styles from './style.module.css';
import { SupportMenu } from './support-menu';

const MENU_SECTIONS = [ 'usage', 'providers' ] as const;

function AddCreditsMenuItem() {
	const { enabled } = useAgenticFeatures();
	const { data: quota, isError } = useStudioAssistantQuota( { enabled } );
	const openSettings = useOpenSettings();
	if ( ! enabled || ! quota || isError || getStudioCodeAiAccessState( quota ) !== 'available' )
		return null;
	const { state } = getAiCreditStatus( quota );
	if ( state !== 'empty' && ! ( state === 'low' && quota.hasPaymentMethod ) ) return null;
	return (
		<Menu.Item
			className={ styles.primaryAction }
			onClick={ () => openSettings( 'usage', undefined, 'add-credits' ) }
		>
			<CreditIcon />
			{ __( 'Add credits' ) }
		</Menu.Item>
	);
}

function UsageMenuDetail() {
	const { data: quota, isError } = useStudioAssistantQuota();
	const locale = useUserLocale();
	let detail: string | undefined;
	if ( quota && ! isError && getStudioCodeAiAccessState( quota ) === 'available' ) {
		const free = getAiCreditPools( quota ).find( ( pool ) => pool.kind === 'free' );
		if ( free && free.remaining > 0 && free.fraction !== null ) {
			detail = formatFreeAllowanceLeft( free.fraction, locale );
		} else if ( free?.remaining === 0 && quota.purchasedRemaining !== undefined ) {
			const remaining = quota.purchasedRemaining;
			detail = sprintf(
				/* translators: %s: number of AI credits remaining. */
				_n( '%s credit left', '%s credits left', remaining ),
				new Intl.NumberFormat( locale ).format( remaining )
			);
		}
	}
	return detail ? <span className={ styles.itemDetail }>{ detail }</span> : null;
}

export function UserMenu() {
	const connector = useConnector();
	const { data: user } = useAuthUser();
	const openSettingsDialog = useOpenSettings();
	const openSettings = () => openSettingsDialog();
	const { promptRef, ...account } = useWordPressAccountAction< HTMLDivElement >( {
		source: 'settings',
		analytics: { placement: 'account_menu', intent: 'account' },
		trackExposure: user === null,
	} );
	const [ logoutOpen, setLogoutOpen ] = useState( false );
	const [ inviteOpen, setInviteOpen ] = useState( false );
	const getStudioReferral = useConnector().getStudioReferral;
	const canInvite = !! user && !! getStudioReferral;
	const trigger = useRef< HTMLButtonElement >( null );
	const settingsSections = getSections( 'studio', { signedIn: !! user } );
	const sections = MENU_SECTIONS.flatMap( ( id ) =>
		settingsSections.filter( ( section ) => section.id === id )
	);

	return (
		<div className={ styles.root }>
			<div className={ styles.row }>
				<Menu.Root>
					<Menu.Trigger
						render={
							<IconButton
								ref={ trigger }
								variant="muted-ghost"
								icon={ user ? <Gravatar email={ user.email } /> : <LoginIcon /> }
								label={ user ? user.displayName || user.email : __( 'Account' ) }
							/>
						}
					/>
					<Menu.Popup side="top" align="start" className={ styles.popup }>
						<AppUpdateButton
							placement="menu"
							className={ styles.primaryAction }
							menuFallback={ user && <AddCreditsMenuItem /> }
						/>
						{ user && (
							<>
								<div className={ styles.account }>
									<Gravatar email={ user.email } />
									<div className={ styles.accountText }>
										<span className={ styles.accountName }>{ user.displayName || user.email }</span>
										{ user.displayName ? (
											<span className={ styles.accountEmail }>{ user.email }</span>
										) : null }
									</div>
								</div>
								<Menu.Separator />
							</>
						) }
						{ sections.map( ( section ) => (
							<Menu.Item key={ section.id } onClick={ () => openSettingsDialog( section.id ) }>
								<section.icon />
								<span className={ styles.itemLabel }>
									{ section.id === 'providers' ? __( 'Manage models' ) : section.label }
								</span>
								{ section.id === 'usage' && <UsageMenuDetail /> }
							</Menu.Item>
						) ) }
						{ canInvite && (
							<Menu.Item
								onClick={ () => {
									void connector
										.trackEvent( TRACKS_EVENTS.INVITE_DIALOG_OPENED )
										.catch( () => undefined );
									setInviteOpen( true );
								} }
							>
								<GiftIcon />
								{ __( 'Invite a friend' ) }
							</Menu.Item>
						) }
						<SupportMenu />
						<Menu.Item
							onClick={ () =>
								void connector.openExternalUrl( 'https://wordpress.studio/changelog/' )
							}
						>
							<ChangelogIcon />
							<span className={ styles.itemLabel }>{ __( 'Changelog' ) }</span>
							<ExternalLinkIcon className={ styles.itemDetail } data-icon="inline-end" />
						</Menu.Item>
						<Menu.Item onClick={ openSettings }>
							<SettingsIcon />
							<span className={ styles.itemLabel }>{ __( 'Settings' ) }</span>
							<kbd className={ styles.itemDetail }>{ displayShortcut.primary( ',' ) }</kbd>
						</Menu.Item>
						<Menu.Separator />
						{ user ? (
							<Menu.Item onClick={ () => setLogoutOpen( true ) }>
								<LogoutIcon />
								{ __( 'Log out' ) }
							</Menu.Item>
						) : (
							<Menu.Item
								ref={ promptRef }
								disabled={ !! account.offlineMessage }
								onClick={ () => account.mutate( undefined, { onError: account.showError } ) }
							>
								<LoginIcon />
								<span className={ styles.itemLabel }>{ account.label }</span>
							</Menu.Item>
						) }
					</Menu.Popup>
				</Menu.Root>
				<div className={ styles.updateSlot }>
					<AppUpdateButton />
				</div>
				<IconButton
					variant="muted-ghost"
					icon={ <SettingsIcon /> }
					label={ __( 'Settings' ) }
					onClick={ openSettings }
				/>
			</div>
			<LogoutDialog open={ logoutOpen } onOpenChange={ setLogoutOpen } finalFocus={ trigger } />
			<InviteDialog open={ inviteOpen } onOpenChange={ setInviteOpen } finalFocus={ trigger } />
		</div>
	);
}
