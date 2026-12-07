import { Button, IconButton, Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { EllipsisVerticalIcon, ExternalLinkIcon } from '@studio/ds/icons';
import {
	getProvider,
	getProviderAccountLabel,
	type AiProviderId,
	type ConnectMethod,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useContext, useImperativeHandle, type Ref, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useConnectProvider,
	useDisconnectProvider,
} from '@/data/queries/use-ai-settings';
import { ProviderLogo } from '@/features/account';
import { SettingsHelpLink } from '../settings-help-link';
import { ProviderSignInContext } from '../settings-dialog/context';
import { ModelProviderStatus } from './model-provider-status';
import { ProviderModels, ResetModelsMenuItem } from './provider-models';
import { SettingsRow } from './rows';
import { ModelProviderFormDialog } from './model-provider-form-dialog';
import styles from './style.module.css';
import type { DocsLinkKey } from '@studio/common/lib/docs-links';

const providerDocs: Record< AiProviderId, DocsLinkKey > = {
	wpcom: 'docsWordPressComProvider',
	anthropic: 'docsAnthropicProvider',
	openai: 'docsOpenAiProvider',
	gemini: 'docsGeminiProvider',
	'github-copilot': 'docsGitHubCopilotProvider',
	meta: 'docsMetaProvider',
	xai: 'docsXaiProvider',
	openrouter: 'docsOpenRouterProvider',
	'local-llm': 'docsLocalLlmProvider',
};

export function ModelProviderConnectionRow( {
	provider,
	methods,
	method,
	connection,
	onConnected,
	connectRef,
}: {
	provider: AiProviderId;
	methods: ConnectMethod[];
	method?: string;
	connection?: ReturnType< typeof useConnectProvider >;
	onConnected?: () => void;
	connectRef?: Ref< ( onSuccess?: () => void ) => void >;
} ) {
	const descriptor = getProvider( provider );
	const openSignIn = useContext( ProviderSignInContext );
	const local = provider === 'local-llm';
	const connector = useConnector();
	const settings = useAiSettings();
	const providerConnection = useConnectProvider( provider );
	const connect = connection ?? providerConnection;
	const disconnect = useDisconnectProvider( provider );
	const offline = useOffline();
	const account = settings.data?.accounts[ provider ];
	const connected = account?.connected && ( ! method || account.method === method );
	const chatgpt = method === 'chatgpt';
	const grok = method === 'grok';
	const title = getProviderAccountLabel( provider, method );
	const [ form, setForm ] = useState< { methodId?: string; onConnected?: () => void } | null >(
		null
	);
	const unavailable = offline && ! local;
	const afterConnect = useRef< () => void >( undefined );
	const show = ( id?: string ) => {
		const picked = methods.find( ( item ) => item.id === id );
		if ( chatgpt && picked ) {
			connect.mutate( { method: picked.id }, { onSuccess: afterConnect.current ?? onConnected } );
			return;
		}
		if ( picked && picked.kind !== 'form' ) {
			setForm( null );
			openSignIn( provider, picked.id, afterConnect.current ?? onConnected );
			return;
		}
		setForm( { methodId: id, onConnected: afterConnect.current ?? onConnected } );
	};
	const start = ( onSuccess?: () => void ) => {
		if ( unavailable || settings.isPending || connect.isPending ) return;
		afterConnect.current = onSuccess;
		show( methods.length === 1 ? methods[ 0 ].id : undefined );
	};
	useImperativeHandle( connectRef, () => start );
	const close = () => {
		afterConnect.current = undefined;
		setForm( null );
	};
	let description = chatgpt
		? __( 'Use your ChatGPT plan.' )
		: grok
		? __( 'Use your Grok Build subscription.' )
		: method === 'api-key'
		? provider === 'openai'
			? __( 'Use an OpenAI API key.' )
			: __( 'Use an xAI API key.' )
		: descriptor.description?.();
	if ( method && account?.connected && ! connected )
		description = chatgpt
			? __( 'Signing in replaces the connected OpenAI API key.' )
			: grok
			? __( 'Signing in replaces the connected xAI API key.' )
			: provider === 'openai'
			? __( 'Connecting replaces the connected ChatGPT account.' )
			: __( 'Connecting replaces the connected Grok Build account.' );
	if ( provider === 'anthropic' )
		description = __( 'Use Claude with your subscription or an API key.' );
	if ( connected ) {
		description = account.summary || account.note;
		if ( account.method === 'api-key' )
			description = account.summary
				? sprintf( __( 'API key ending in %s' ), account.summary.slice( -4 ) )
				: __( 'API key' );
		if ( account.method === 'setup-token' ) description = __( 'Claude subscription' );
		if ( account.method === 'chatgpt' ) description = account.summary || __( 'ChatGPT plan' );
		if ( provider === 'openrouter' && account.method === 'sign-in' ) description = undefined;
	}
	const external =
		! grok && provider !== 'github-copilot' && methods.length === 1 && methods[ 0 ].kind !== 'form';
	const signingIn = chatgpt && connect.isPending && connect.variables?.method === 'chatgpt';
	function actionLabel( item: ConnectMethod ) {
		const current = connected && account.method === item.id;
		switch ( item.id ) {
			case 'api-key':
				return current ? __( 'Replace API key…' ) : __( 'Switch to API key…' );
			case 'setup-token':
				return current ? __( 'Replace token…' ) : __( 'Switch to Claude subscription…' );
			case 'chatgpt':
				return current ? __( 'Switch ChatGPT account…' ) : __( 'Switch to ChatGPT…' );
			case 'github':
				return __( 'Switch GitHub account…' );
			case 'grok':
				return current ? __( 'Switch Grok Build account…' ) : __( 'Switch to Grok Build…' );
			case 'sign-in':
				return current ? __( 'Switch OpenRouter account…' ) : __( 'Sign in with OpenRouter…' );
			case 'server':
				return __( 'Edit connection…' );
			default:
				return item.label();
		}
	}
	return (
		<>
			<SettingsRow
				title={ title }
				settingId={ chatgpt ? 'chatgpt-provider' : grok ? 'grok-provider' : provider + '-provider' }
				icon={ <ProviderLogo provider={ provider } method={ method } /> }
				description={
					connected ? (
						<ModelProviderStatus detail={ description } local={ local } />
					) : (
						<>
							{ description } <SettingsHelpLink docsLinksKey={ providerDocs[ provider ] } />
						</>
					)
				}
				error={
					( chatgpt && connect.variables?.method === 'chatgpt' ? connect.error : null )?.message ??
					disconnect.error?.message
				}
			>
				{ signingIn ? (
					<div className={ styles.providerSignInActions }>
						{ connect.pending && (
							<Button
								disabled={ unavailable }
								onClick={ () => {
									const url = connect.pending?.url;
									if ( url )
										void connector
											.openExternalUrl( url )
											.catch( ( error ) => toast.error( errorMessage( error ) ) );
								} }
							>
								{ __( 'Retry' ) }
								<ExternalLinkIcon data-icon="inline-end" />
							</Button>
						) }
						<Button
							onClick={ () => {
								connect.cancel();
								connect.reset();
							} }
						>
							{ __( 'Cancel' ) }
						</Button>
					</div>
				) : connected ? (
					<Menu.Root>
						<Menu.Trigger
							render={
								<IconButton
									variant="outline"
									icon={ <EllipsisVerticalIcon /> }
									label={ sprintf( __( '%s actions' ), title ) }
									disabled={ disconnect.isPending || connect.isPending }
								/>
							}
						/>
						<Menu.Popup align="end">
							{ methods.map( ( item ) => (
								<Menu.Item
									key={ item.id }
									disabled={ unavailable }
									onClick={ () => {
										afterConnect.current = undefined;
										show( item.id );
									} }
								>
									{ actionLabel( item ) }
								</Menu.Item>
							) ) }
							{ account.links?.map( ( link ) => (
								<Menu.Item
									key={ link.url }
									onClick={ () => void connector.openExternalUrl( link.url ) }
								>
									{ link.label }
									<Menu.Shortcut>
										<ExternalLinkIcon data-icon="inline-end" />
									</Menu.Shortcut>
								</Menu.Item>
							) ) }
							<ResetModelsMenuItem provider={ provider } account={ account } />
							<Menu.Separator />
							<Menu.Item destructive onClick={ () => disconnect.mutate() }>
								{ __( 'Disconnect' ) }
							</Menu.Item>
						</Menu.Popup>
					</Menu.Root>
				) : (
					<Button
						aria-haspopup={ external ? undefined : 'dialog' }
						disabled={ unavailable || settings.isPending || connect.isPending }
						onClick={ () => start() }
					>
						{ chatgpt
							? __( 'Sign in with ChatGPT' )
							: grok
							? __( 'Sign in with Grok Build' )
							: __( 'Connect' ) }
						{ external && <ExternalLinkIcon data-icon="inline-end" /> }
					</Button>
				) }
			</SettingsRow>
			{ connected && <ProviderModels provider={ provider } account={ account } /> }
			{ form && (
				<ModelProviderFormDialog
					provider={ provider }
					methods={ methods }
					initialMethod={ form.methodId }
					connected={ connected }
					address={ local && connected ? account.summary : undefined }
					connect={ connect }
					onSignIn={ show }
					onConnected={ form.onConnected }
					onClose={ close }
				/>
			) }
		</>
	);
}
