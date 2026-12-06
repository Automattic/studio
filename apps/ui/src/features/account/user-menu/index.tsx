import {
	formatCreditPercentage,
	getAiCreditPools,
	getAiCreditStatus,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
import { IconButton, Menu } from '@studio/ds';
import { CreditIcon, LoginIcon, LogoutIcon, SettingsIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useAgenticFeatures } from '@/data/queries/use-agentic-features';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useAuthUser, useLogout } from '@/data/queries/use-auth-user';
import { getSections } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { AccountPromptDialog } from '@/features/account/account-prompt';
import { Gravatar } from '@/features/account/gravatar';
import { AppUpdateButton } from '@/features/notifications';
import styles from './style.module.css';
import { SupportMenu } from './support-menu';

const MENU_SECTIONS: string[] = [ 'providers', 'usage' ];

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
	if (
		quota &&
		! isError &&
		getStudioCodeAiAccessState( quota ) === 'available' &&
		quota.allowanceRemaining !== undefined &&
		quota.purchasedRemaining !== undefined
	) {
		const available = getAiCreditPools( quota ).filter( ( pool ) => pool.remaining > 0 );
		const fraction = available.length ? available[ 0 ].fraction : 0;
		if ( fraction !== null ) {
			const percent = formatCreditPercentage( fraction, locale );
			detail =
				available.length > 1
					? sprintf(
							/* translators: %s: percentage of the free allowance remaining when purchased credits are also available. */ __(
								'%s free left'
							),
							percent
					  )
					: sprintf( /* translators: %s: percentage remaining. */ __( '%s left' ), percent );
		}
	}
	return detail ? <span className={ styles.itemDetail }>{ detail }</span> : null;
}

export function UserMenu() {
	const { data: user } = useAuthUser();
	const logout = useLogout();
	const openSettingsDialog = useOpenSettings();
	const openSettings = () => openSettingsDialog();
	const [ promptOpen, setPromptOpen ] = useState( false );
	if ( user && promptOpen ) {
		setPromptOpen( false );
	}
	const trigger = useRef< HTMLButtonElement >( null );
	const sections = getSections( 'studio', { signedIn: !! user } ).filter( ( section ) =>
		MENU_SECTIONS.includes( section.id )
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
								icon={
									user ? (
										<Gravatar email={ user.email } className={ styles.avatar } />
									) : (
										<LoginIcon />
									)
								}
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
								<span className={ styles.itemLabel }>{ section.label }</span>
								{ section.id === 'usage' && <UsageMenuDetail /> }
							</Menu.Item>
						) ) }
						<SupportMenu />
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
		</div>
	);
}
