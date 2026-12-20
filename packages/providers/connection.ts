import { __ } from '@wordpress/i18n';
import { getProvider } from './registry';
import type { ConnectMethod, FormSchema, ProviderId } from './types';

// One field of a form, as a surface renders it.
export interface FormField {
	name: string;
	title: string;
	description?: string;
	placeholder?: string;
	// Never shown back: a password input, or a masked prompt.
	secret: boolean;
	// Whether it needs a value; one whose schema accepts an empty value may be left empty.
	required: boolean;
	// An error message for the value, or undefined when it is valid.
	validate( value: string ): string | undefined;
	// The value as the provider stores it, such as a pasted token without its line breaks; one
	// the schema rejects comes back as given.
	clean( value: string ): string;
}

// The provider's method with that id, or its first.
export function getConnectMethod( provider: ProviderId, id?: string ): ConnectMethod {
	const methods = getProvider( provider ).account?.methods;
	if ( ! methods ) {
		throw new Error( `${ provider } has no account to connect` );
	}
	return methods.find( ( method ) => method.id === id ) ?? methods[ 0 ];
}

export function getProviderAccountLabel(
	id: ProviderId,
	connection?: string | { connected: false } | { connected: true; method?: string }
) {
	const method =
		typeof connection === 'string'
			? connection
			: connection?.connected
			? connection.method
			: undefined;
	if ( id === 'openai' ) {
		if ( method === 'chatgpt' ) return __( 'ChatGPT' );
		if ( method === 'api-key' ) return __( 'OpenAI API' );
	}
	if ( id === 'xai' ) {
		if ( method === 'grok' ) return __( 'Grok Build' );
		if ( method === 'api-key' ) return __( 'xAI API' );
	}
	return getProvider( id ).label;
}

// Whether only a process on the user's computer can connect with the method: a sign-in that comes
// back to it or polls endpoints a browser can't call, or a method that says so.
export function needsHost( {
	kind,
	hostOnly,
}: {
	kind?: ConnectMethod[ 'kind' ];
	hostOnly?: boolean;
} ): boolean {
	return kind === 'loopback' || kind === 'device' || hostOnly === true;
}

// The fields of a form's schema, with their titles, descriptions and examples from its `meta`.
export function getFormFields( input: FormSchema ): FormField[] {
	return Object.entries( input.shape ).map( ( [ name, schema ] ) => {
		const meta = schema.meta() ?? {};
		const examples = Array.isArray( meta.examples ) ? meta.examples : [];
		return {
			name,
			title: typeof meta.title === 'string' ? meta.title : name,
			description: typeof meta.description === 'string' ? meta.description : undefined,
			placeholder: typeof examples[ 0 ] === 'string' ? examples[ 0 ] : undefined,
			secret: meta.writeOnly === true,
			required: ! schema.safeParse( '' ).success,
			validate: ( value ) => {
				const result = schema.safeParse( value );
				return result.success ? undefined : result.error.issues[ 0 ]?.message;
			},
			clean: ( value ) => {
				const result = schema.safeParse( value );
				return result.success ? result.data : value;
			},
		};
	} );
}
