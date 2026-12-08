import {
	formatFreeAllowanceLeft,
	getAiCreditPools,
	getAiCreditStatus,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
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
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAgenticFeatures } from '@/data/queries/use-agentic-features';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useAuthUser, useLogout } from '@/data/queries/use-auth-user';
import { getSections } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { AccountPromptDialog } from '@/features/account/account-prompt';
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
	const logout = useLogout();
	const openSettingsDialog = useOpenSettings();
	const openSettings = () => openSettingsDialog();
	const [ promptOpen, setPromptOpen ] = useState( false );
	const [ inviteOpen, setInviteOpen ] = useState( false );
	const getStudioReferral = useConnector().getStudioReferral;
	const canInvite = !! user && !! getStudioReferral;
	if ( user && promptOpen ) {
		setPromptOpen( false );
	}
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
							<Menu.Item onClick={ () => setInviteOpen( true ) }>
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
							<Menu.Item
								onClick={ () =>
									logout.mutate( undefined, {
										onError: ( logoutError ) =>
											toast.error( __( 'Could not log out' ), {
												description: logoutError.message,
											} ),
									} )
								}
							>
								<LogoutIcon />
								{ __( 'Log out' ) }
							</Menu.Item>
						) : (
							<Menu.Item onClick={ () => setPromptOpen( true ) }>
								<LoginIcon />
								{ __( 'Log in or create account' ) }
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
			<AccountPromptDialog
				open={ promptOpen }
				onOpenChange={ setPromptOpen }
				finalFocus={ trigger }
				title={ __( 'Do more with WordPress' ) }
				description={ __(
					'Create a free WordPress.com account to build with the agent, share previews, and publish.'
				) }
				source="settings"
				analytics={ { placement: 'account_menu', intent: 'account' } }
			/>
			<InviteDialog open={ inviteOpen } onOpenChange={ setInviteOpen } finalFocus={ trigger } />
		</div>
	);
}
