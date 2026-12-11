import {
	Button,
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
	Input,
} from '@studio/ds';
import {
	getFormFields,
	getProvider,
	type AiProviderId,
	type ConnectMethod,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useAiSettings, type useConnectProvider } from '@/data/queries/use-ai-settings';
import { Markdown } from '@/features/chats';
import { getProviderReplacementNotice } from '@/features/model-presentation';
import { LearnMoreLink } from '@/features/onboarding';
import { providerDocs } from './provider-docs';
import styles from './style.module.css';

export function ModelProviderFormDialog( {
	provider,
	methods,
	initialMethod,
	connected = false,
	address,
	connect,
	onSignIn,
	onConnected,
	onClose,
}: {
	provider: AiProviderId;
	methods: ConnectMethod[];
	initialMethod?: string;
	connected?: boolean;
	address?: string;
	connect: ReturnType< typeof useConnectProvider >;
	onSignIn: ( method: string ) => void;
	onConnected?: () => void;
	onClose: () => void;
} ) {
	const descriptor = getProvider( provider );
	const local = provider === 'local-llm';
	const [ methodId, setMethodId ] = useState( initialMethod );
	const [ values, setValues ] = useState< Record< string, string > >( address ? { address } : {} );
	const [ invalidField, setInvalidField ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const firstChoice = useRef< HTMLButtonElement >( null );
	const input = useRef< HTMLInputElement >( null );
	const inputId = useId();
	const errorId = useId();
	const method = methods.find( ( item ) => item.id === methodId );
	const fields = method?.kind === 'form' ? getFormFields( method.input() ) : [];
	const apiKeyField =
		method?.id === 'api-key' && provider !== 'openrouter' && fields.length === 1
			? fields[ 0 ]
			: undefined;
	const { data: settings } = useAiSettings();
	const account = settings?.accounts[ provider ];
	const replacement = account?.connected
		? getProviderReplacementNotice( provider, account.method, method?.id )
		: undefined;
	const purpose = local
		? __( 'Use models from your local server in chat.' )
		: sprintf(
				/* translators: %s: an AI model provider such as OpenAI. */
				__( 'Use %s models in chat.' ),
				provider === 'anthropic' ? 'Claude' : provider === 'xai' ? 'Grok' : descriptor.label
		  );
	const filled = fields.every( ( field ) => ! field.required || values[ field.name ]?.trim() );

	function choose( item: ConnectMethod ) {
		if ( item.kind !== 'form' ) {
			onSignIn( item.id );
			return;
		}
		setMethodId( item.id );
	}
	function choiceLabel( item: ConnectMethod ) {
		if ( item.id === 'api-key' ) return __( 'Use an API key' );
		if ( item.id === 'setup-token' ) return __( 'Use a Claude subscription' );
		if ( item.id === 'chatgpt' ) return __( 'Use ChatGPT' );
		return item.label();
	}
	return (
		<Dialog
			open
			onOpenChange={ ( next ) => {
				if ( ! next ) onClose();
			} }
		>
			<DialogContent layout="compact" initialFocus={ method ? input : firstChoice }>
				<DialogHeader>
					<DialogTitle>
						{ method
							? local
								? connected
									? __( 'Edit local connection' )
									: __( 'Connect to Local LLM' )
								: apiKeyField
								? provider === 'gemini'
									? __( 'Google Gemini API key' )
									: apiKeyField.title
								: method.label()
							: sprintf( __( 'Connect to %s' ), descriptor.label ) }
					</DialogTitle>
					<DialogDescription render={ <div /> }>
						{ apiKeyField ? (
							<Markdown>
								{ [ purpose, apiKeyField.description, method?.instructions?.(), replacement ]
									.filter( Boolean )
									.join( ' ' ) }
							</Markdown>
						) : (
							[
								purpose,
								fields.length === 1 ? fields[ 0 ].description : method?.instructions?.(),
								replacement,
							]
								.filter( Boolean )
								.join( ' ' )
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
									onClick={ () => choose( item ) }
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
									form.querySelector< HTMLInputElement >( '[name="' + field.name + '"]' )?.focus();
									return;
								}
							}
							try {
								await connect.mutateAsync( {
									method: method.id,
									input: values,
								} );
								onConnected?.();
								onClose();
							} catch ( cause ) {
								if ( form.isConnected ) {
									setInvalidField( fields[ fields.length - 1 ].name );
									setError( errorMessage( cause ) );
								} else toast.error( sprintf( __( 'Couldn’t connect to %s' ), descriptor.label ) );
							}
						} }
					>
						{ fields.length === 1 && ! apiKeyField && (
							<div className={ styles.connectInstructions } id={ inputId }>
								<Markdown>{ method.instructions?.() ?? '' }</Markdown>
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
											invalid ? errorId : fields.length === 1 && ! apiKeyField ? inputId : undefined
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
							{ method.id === 'api-key' && (
								<LearnMoreLink
									docsLinksKey={ providerDocs[ provider ] }
									label={ __( 'Learn more' ) }
									variant="outline"
									className={ styles.providerHelpAction }
								/>
							) }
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
	);
}
