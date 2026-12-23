import { Button, IconButton, Menu } from '@studio/ds';
import { EllipsisVerticalIcon, ExternalLinkIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useAuthUser, useWordPressAccountAction } from '@/data/queries/use-auth-user';
import { Gravatar, LogoutDialog } from '@/features/account';
import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';
import type { KeyboardEvent } from 'react';

function keepMenuEscapeInSettings( event: KeyboardEvent< HTMLElement > ) {
	if (
		event.key === 'Escape' &&
		( event.currentTarget.getAttribute( 'role' ) === 'menu' ||
			event.currentTarget.getAttribute( 'aria-expanded' ) === 'true' )
	) {
		event.stopPropagation();
	}
}

export function AccountSection() {
	const connector = useConnector();
	const { data: user, isError } = useAuthUser();
	const [ logoutOpen, setLogoutOpen ] = useState( false );
	const { promptRef, ...account } = useWordPressAccountAction( {
		source: 'settings',
		analytics: { placement: 'settings_account', intent: 'account' },
		trackExposure: user === null,
	} );
	const action = useRef< HTMLButtonElement >( null );
	const restoreFocus = useRef( false );
	const loginButton = useCallback(
		( element: HTMLButtonElement | null ) => {
			action.current = element;
			promptRef( element );
		},
		[ promptRef ]
	);
	useEffect( () => {
		if ( user === undefined || ! restoreFocus.current ) return;
		restoreFocus.current = false;
		action.current?.focus();
	}, [ user ] );
	const destinations = [
		{ label: __( 'Manage account' ), url: 'https://my.wordpress.com/me/account' },
		{ label: __( 'Manage sites' ), url: 'https://my.wordpress.com/sites' },
	];

	return (
		<SettingsGroup title={ __( 'Account' ) }>
			<SettingsRow
				settingId="wpcom-account"
				showCopyLink={ false }
				icon={
					user?.email ? (
						<span className={ styles.accountAvatar }>
							<Gravatar email={ user.email } />
						</span>
					) : undefined
				}
				title={ user?.displayName || user?.email || __( 'WordPress.com' ) }
				clampTitle={ !! user }
				description={
					user
						? user.displayName && user.email !== user.displayName && user.email
						: user === null
						? account.offlineMessage ?? __( 'Build with AI, share previews, and publish.' )
						: isError
						? __( 'Couldn’t load your account.' )
						: __( 'Checking your account…' )
				}
				error={ user === null ? account.error?.message : undefined }
			>
				{ user ? (
					<div className={ styles.compactActions }>
						<Button ref={ action } onClick={ () => setLogoutOpen( true ) }>
							{ __( 'Log out' ) }
						</Button>
						<Menu.Root modal={ false }>
							<Menu.Trigger
								render={
									<IconButton
										variant="outline"
										icon={ <EllipsisVerticalIcon /> }
										label={ __( 'WordPress.com account actions' ) }
										onKeyDown={ keepMenuEscapeInSettings }
									/>
								}
							/>
							<Menu.Popup align="end" onKeyDown={ keepMenuEscapeInSettings }>
								{ destinations.map( ( { label, url } ) => (
									<Menu.Item key={ url } onClick={ () => void connector.openExternalUrl( url ) }>
										{ label }
										<Menu.Shortcut>
											<ExternalLinkIcon data-icon="inline-end" />
										</Menu.Shortcut>
									</Menu.Item>
								) ) }
							</Menu.Popup>
						</Menu.Root>
					</div>
				) : user === null ? (
					<Button
						ref={ loginButton }
						disabled={ !! account.offlineMessage }
						onClick={ () => account.mutate() }
					>
						{ account.label }
					</Button>
				) : null }
			</SettingsRow>
			<LogoutDialog
				open={ logoutOpen }
				onOpenChange={ setLogoutOpen }
				finalFocus={ action }
				onLoggedOut={ () => {
					restoreFocus.current = true;
				} }
			/>
		</SettingsGroup>
	);
}
