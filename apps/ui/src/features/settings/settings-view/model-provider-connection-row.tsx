import {
	Button,
	CodeBlock,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldError,
	FieldLabel,
	IconButton,
	Input,
	Menu,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { EllipsisVerticalIcon, ExternalLinkIcon } from '@studio/ds/icons';
import {
	getFormFields,
	getProvider,
	type AiProviderId,
	type ConnectMethod,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useContext, useId, useImperativeHandle, type Ref, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	useAiSettings,
	useConnectProvider,
	useDisconnectProvider,
} from '@/data/queries/use-ai-settings';
import { ProviderLogo } from '@/features/account';
import { CopyButton, Markdown } from '@/features/chats';
import { ProviderSignInContext } from '../settings-dialog/context';
import { SettingsHelpLink } from '../settings-help-link';
import { ProviderModels, ResetModelsMenuItem } from './provider-models';
import { SettingsRow } from './rows';
import styles from './style.module.css';

const setupCommand = 'claude setup-token';
export function ModelProviderConnectionRow( {
	provider,
	methods,
	onConnected,
	connectRef,
}: {
	provider: AiProviderId;
	methods: ConnectMethod[];
	onConnected?: () => void;
	connectRef?: Ref< ( onSuccess: () => void ) => void >;
} ) {
	const descriptor = getProvider( provider );
	const openSignIn = useContext( ProviderSignInContext );
	const local = provider === 'local-llm';
	const connector = useConnector();
	const settings = useAiSettings();
	const connect = useConnectProvider( provider );
	const disconnect = useDisconnectProvider( provider );
	const offline = useOffline();
	const account = settings.data?.accounts[ provider ];
	const connected = account?.connected;
	const [ open, setOpen ] = useState( false );
	const [ methodId, setMethodId ] = useState< string >();
	const firstChoice = useRef< HTMLButtonElement >( null );
	const [ values, setValues ] = useState< Record< string, string > >( {} );
	const [ invalidField, setInvalidField ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const inputId = useId();
	const errorId = useId();
	const method = methods.find( ( item ) => item.id === methodId );
	const fields = method?.kind === 'form' ? getFormFields( method.input() ) : [];
	const filled = fields.every( ( field ) => ! field.required || values[ field.name ]?.trim() );
	const input = useRef< HTMLInputElement >( null );
	const changeMethod = ( id?: string ) => {
		setMethodId( id );
		setValues( {} );
		setInvalidField( '' );
		setError( '' );
	};
	const unavailable = offline && ! local;
	const afterConnect = useRef< () => void >( undefined );
	const show = ( id?: string ) => {
		const picked = methods.find( ( item ) => item.id === id );
		if ( picked && picked.kind !== 'form' ) {
			setOpen( false );
			openSignIn( provider, picked.id, afterConnect.current ?? onConnected );
			return;
		}
		changeMethod( id );
		if ( local && connected && account.summary ) setValues( { address: account.summary } );
		setOpen( true );
	};
	useImperativeHandle( connectRef, () => ( onSuccess ) => {
		afterConnect.current = onSuccess;
		show( methods.length === 1 ? methods[ 0 ].id : undefined );
	} );
	const close = () => {
		afterConnect.current = undefined;
		setOpen( false );
		setValues( {} );
		setInvalidField( '' );
	};
	let description = descriptor.description?.();
	if ( provider === 'anthropic' )
		description = __( 'Use Claude with your subscription or an API key.' );
	if ( connected ) {
		description =
			account.summary ||
			account.note ||
			methods.find( ( item ) => item.id === account.method )?.label() ||
			description;
		if ( account.method === 'api-key' )
			description = account.summary
				? sprintf( __( 'API key ending in %s' ), account.summary.slice( -4 ) )
				: __( 'API key' );
		if ( account.method === 'setup-token' )
			description = __( 'Usage counts toward your Claude subscription.' );
		if ( account.method === 'chatgpt' )
			description = account.summary
				? sprintf( __( 'ChatGPT plan · %s' ), account.summary )
				: __( 'ChatGPT plan' );
		if ( provider === 'openrouter' && account.method === 'sign-in' )
			description = __( 'Signed in with OpenRouter.' );
	}
	const external = methods.length === 1 && methods[ 0 ].kind !== 'form';
	const signingIn = connect.isPending && !! connect.pending;
	if ( signingIn )
		description = connect.pending?.code
			? sprintf(
					__( 'Approve the code %1$s on %2$s to connect.' ),
					connect.pending.code,
					descriptor.label
			  )
			: sprintf( __( 'Finish signing in to %s in your browser.' ), descriptor.label );
	function choiceLabel( item: ConnectMethod ) {
		if ( item.id === 'api-key' ) return __( 'Use an API key' );
		if ( item.id === 'setup-token' ) return __( 'Use a Claude subscription' );
		if ( item.id === 'chatgpt' ) return __( 'Use ChatGPT' );
		return item.label();
	}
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
				return current ? __( 'Switch Grok account…' ) : __( 'Switch to Grok…' );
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
				title={ descriptor.label }
				settingId={ provider + '-provider' }
				icon={ <ProviderLogo provider={ provider } /> }
				description={ description }
				error={ disconnect.error?.message }
			>
				{ connected ? (
					<Menu.Root>
						<Menu.Trigger
							render={
								<IconButton
									variant="outline"
									icon={ <EllipsisVerticalIcon /> }
									label={ sprintf( __( '%s actions' ), descriptor.label ) }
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
						disabled={ unavailable || settings.isPending || ( connect.isPending && ! signingIn ) }
						onClick={ () => {
							afterConnect.current = undefined;
							show( methods.length === 1 ? methods[ 0 ].id : undefined );
						} }
					>
						{ signingIn ? __( 'Try again' ) : __( 'Connect' ) }
						{ external && <ExternalLinkIcon data-icon="inline-end" /> }
					</Button>
				) }
			</SettingsRow>
			{ connected && <ProviderModels provider={ provider } account={ account } /> }
			<Dialog
				open={ open }
				onOpenChange={ ( next ) => {
					if ( ! next ) close();
				} }
			>
				<DialogContent initialFocus={ method ? input : firstChoice }>
					<DialogHeader>
						<DialogTitle>
							{ method
								? local
									? connected
										? __( 'Edit local connection' )
										: __( 'Connect to Local LLM' )
									: method.label()
								: sprintf( __( 'Connect to %s' ), descriptor.label ) }
						</DialogTitle>
						<DialogDescription render={ <div /> }>
							{ ! method ? (
								provider === 'anthropic' ? (
									__( 'Choose how you want to use Claude.' )
								) : (
									sprintf( __( 'Choose how to connect your %s account.' ), descriptor.label )
								)
							) : method.id !== 'setup-token' ? (
								fields.length === 1 ? (
									fields[ 0 ].description
								) : (
									method.instructions?.()
								)
							) : (
								<>
									{ __(
										'Run this command in your terminal to get an OAuth token for your Claude subscription. The token is valid for one year.'
									) }{ ' ' }
									<SettingsHelpLink url="https://wordpress.studio/docs/providers/#anthropic" />
								</>
							) }
						</DialogDescription>
					</DialogHeader>
					{ ! method ? (
						<>
							<div className={ styles.providerChoices }>
								{ methods.map( ( item, index ) => (
									<Button
										ref={ index === 0 ? firstChoice : undefined }
										key={ item.id }
										onClick={ () => show( item.id ) }
									>
										{ choiceLabel( item ) }
									</Button>
								) ) }
							</div>
							<DialogFooter>
								<DialogClose render={ <Button /> }>{ __( 'Cancel' ) }</DialogClose>
							</DialogFooter>
						</>
					) : (
						<form
							className={ styles.providerDialogForm }
							onSubmit={ async ( event ) => {
								event.preventDefault();
								if ( connect.isPending || ! filled ) return;
								const form = event.currentTarget;
								for ( const field of fields ) {
									const invalid = field.validate( values[ field.name ] ?? '' );
									if ( invalid ) {
										setInvalidField( field.name );
										setError( invalid );
										form
											.querySelector< HTMLInputElement >( '[name="' + field.name + '"]' )
											?.focus();
										return;
									}
								}
								const done = afterConnect.current ?? onConnected;
								try {
									await connect.mutateAsync( {
										method: method.id,
										input: values,
									} );
									done?.();
									close();
								} catch ( cause ) {
									if ( form.isConnected ) {
										setInvalidField( fields[ fields.length - 1 ].name );
										setError( errorMessage( cause ) );
									} else toast.error( sprintf( __( 'Couldn’t connect to %s' ), descriptor.label ) );
								}
							} }
						>
							{ fields.length === 1 && (
								<div className={ styles.connectInstructions } id={ inputId }>
									{ method.id !== 'setup-token' ? (
										<Markdown>{ method.instructions?.() ?? '' }</Markdown>
									) : (
										<CodeBlock code={ setupCommand } language="sh">
											<CopyButton
												text={ setupCommand }
												label={ __( 'Copy' ) }
												className={ styles.codeBlockCopyButton }
											/>
										</CodeBlock>
									) }
								</div>
							) }
							{ fields.map( ( field, index ) => {
								const value = values[ field.name ] ?? '';
								const invalid = invalidField === field.name && !! error;
								const setValue = ( next: string ) => {
									setValues( ( prev ) => ( { ...prev, [ field.name ]: next } ) );
									setError( '' );
								};
								return (
									<Field key={ field.name }>
										{ fields.length > 1 && (
											<FieldLabel htmlFor={ inputId + field.name }>
												{ field.required
													? field.title
													: sprintf( __( '%s (optional)' ), field.title ) }
											</FieldLabel>
										) }
										<Input
											id={ inputId + field.name }
											name={ field.name }
											ref={ index === 0 ? input : undefined }
											autoFocus={ index === 0 }
											aria-label={ field.title }
											type={ field.secret ? 'password' : 'text' }
											autoComplete="off"
											placeholder={
												method.id === 'api-key'
													? __( 'Paste API key' )
													: method.id === 'setup-token'
													? __( 'Paste OAuth token' )
													: field.placeholder
											}
											value={ value }
											disabled={ connect.isPending }
											aria-invalid={ invalid || undefined }
											aria-describedby={
												invalid ? errorId : fields.length === 1 ? inputId : undefined
											}
											onChange={ ( event ) => setValue( event.target.value ) }
											onPaste={ ( event ) => {
												event.preventDefault();
												const el = event.currentTarget;
												setValue(
													field.clean(
														value.slice( 0, el.selectionStart ?? value.length ) +
															event.clipboardData.getData( 'text' ) +
															value.slice( el.selectionEnd ?? value.length )
													)
												);
											} }
										/>
										{ invalid && <FieldError id={ errorId }>{ error }</FieldError> }
									</Field>
								);
							} ) }
							<DialogFooter>
								<DialogClose render={ <Button /> } disabled={ connect.isPending }>
									{ __( 'Cancel' ) }
								</DialogClose>
								<Button
									variant="accent"
									type="submit"
									loading={ connect.isPending }
									disabled={ ! filled || connect.isPending }
								>
									{ connected ? __( 'Save' ) : __( 'Connect' ) }
								</Button>
							</DialogFooter>
						</form>
					) }
				</DialogContent>
			</Dialog>
		</>
	);
}
