import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE, REMOTE_READ } from './define-tool';
import { textResult } from './utils';

const RECORD_TYPES = [ 'A', 'AAAA', 'ALIAS', 'CNAME', 'MX', 'NS', 'TXT' ];

const remoteSite = Type.Optional(
	Type.String( {
		description:
			'A WordPress.com or Pressable site, by its URL or numeric ID, such as the `remoteSite` of an entry from site_connected_remote_sites',
	} )
);

const recordName = Type.String( {
	description: '`@` for the domain itself, or a subdomain such as `www`',
} );

function json( value: unknown ) {
	return textResult( JSON.stringify( value, null, 2 ) );
}

function required< T >( value: T | undefined, name: string, action: string ): T {
	if ( value === undefined || ( Array.isArray( value ) && ! value.length ) ) {
		throw new Error( `${ action } needs \`${ name }\`.` );
	}
	return value;
}

export const domainLookupTool = defineTool(
	'domain_lookup',
	'Reads domains on WordPress.com as the signed-in user, changing nothing. The `domains` skill says how to use it; load it first. ' +
		'`search` suggests available domains for `query`, and `check` says how each of `domains` can be had: `kinds` lists `register`, `transfer` (from its registrar) or `connect` (kept at its registrar, pointed at a WordPress.com site), empty with a `reason` when it can’t be had. `price` is the first year’s, which can be on sale below `renewalPrice`; `free` means the plan of `remoteSite` pays the first year. ' +
		'`list` gives the domains of `remoteSite`, or of the whole account without it. ' +
		'`dns` gives the DNS records of `domain`; `managed` ones are set by WordPress.com. `nameservers` gives its nameservers; `usesProvider` false means its WordPress.com DNS records have no effect.',
	{
		action: Type.Enum( [ 'search', 'check', 'list', 'dns', 'nameservers' ] ),
		query: Type.Optional( Type.String( { description: 'search: words such as the site’s name' } ) ),
		tlds: Type.Optional(
			Type.Array( Type.String(), { description: 'search: only these endings, such as `com`' } )
		),
		count: Type.Optional( Type.Number( { description: 'search: how many, 10 by default' } ) ),
		domains: Type.Optional( Type.Array( Type.String(), { description: 'check: the domains' } ) ),
		domain: Type.Optional( Type.String( { description: 'dns, nameservers: the domain' } ) ),
		remoteSite,
	},
	async ( args, context ) => {
		const { domains } = context.host;
		switch ( args.action ) {
			case 'search':
				return json(
					await domains.search( required( args.query, 'query', 'search' ), {
						count: args.count,
						tlds: args.tlds,
						remoteSite: args.remoteSite,
					} )
				);
			case 'check':
				return json(
					await domains.check( required( args.domains, 'domains', 'check' ), args.remoteSite )
				);
			case 'list':
				return json( await domains.list( args.remoteSite ) );
			case 'dns':
				return json( await domains.dns( required( args.domain, 'domain', 'dns' ) ) );
			default:
				return json(
					await domains.nameservers( required( args.domain, 'domain', 'nameservers' ) )
				);
		}
	},
	{
		annotations: REMOTE_READ,
		promptSnippet:
			'Search and check domains on WordPress.com, and read a domain’s list, DNS records or nameservers.',
	}
);

export const domainChangeTool = defineTool(
	'domain_change',
	'Changes domains on WordPress.com as the signed-in user. ' +
		'`add` puts `domain` in the cart and returns `checkoutUrl`, where the user completes the purchase: nothing is paid here. It is the cart of `remoteSite`, or with no site, or one WordPress.com doesn’t host (`onItsOwn`), the domain is bought on its own. `kind` is how to get a registered domain, `transfer` needing the `authCode` its registrar gives; `connect` needs a site WordPress.com hosts. ' +
		'`set_primary` makes `domain` the address `remoteSite` shows under. ' +
		'`update_dns` removes the records in `remove` (each one of a type and name, or all of them without `value`, including the ones WordPress.com manages) and adds the ones in `add`, in one change, and returns the records; `nameservers` comes back when the domain doesn’t use WordPress.com’s, so the records have no effect yet. ' +
		'`set_nameservers` points the domain at `nameservers`, such as a host’s, or at WordPress.com’s with `useWordPressComNameservers`.',
	{
		action: Type.Enum( [ 'add', 'set_primary', 'update_dns', 'set_nameservers' ] ),
		domain: Type.String( { description: 'The domain, such as example.com' } ),
		remoteSite,
		kind: Type.Optional( Type.Enum( [ 'register', 'transfer', 'connect' ] ) ),
		authCode: Type.Optional(
			Type.String( { description: 'add: a transfer’s authorization code' } )
		),
		add: Type.Optional(
			Type.Array(
				Type.Object( {
					type: Type.Enum( RECORD_TYPES ),
					name: recordName,
					value: Type.String( { description: 'An address, a hostname or text' } ),
					ttl: Type.Optional( Type.Number( { description: 'Seconds, 300 to 86400' } ) ),
					priority: Type.Optional( Type.Number( { description: 'MX priority' } ) ),
				} ),
				{ description: 'update_dns: records to add' }
			)
		),
		remove: Type.Optional(
			Type.Array(
				Type.Object( {
					type: Type.Enum( RECORD_TYPES ),
					name: recordName,
					value: Type.Optional( Type.String() ),
				} ),
				{ description: 'update_dns: records to remove' }
			)
		),
		nameservers: Type.Optional(
			Type.Array( Type.String(), { description: 'set_nameservers: at least two' } )
		),
		useWordPressComNameservers: Type.Optional( Type.Boolean() ),
	},
	async ( args, context ) => {
		const { domains } = context.host;
		switch ( args.action ) {
			case 'add':
				return json(
					await domains.add(
						args.domain,
						{ kind: args.kind, authCode: args.authCode, remoteSite: args.remoteSite },
						context.onProgress,
						context.tracks
					)
				);
			case 'set_primary':
				await domains.setPrimary(
					args.domain,
					required( args.remoteSite, 'remoteSite', 'set_primary' )
				);
				return textResult( `${ args.domain } is now the primary domain of ${ args.remoteSite }.` );
			case 'update_dns':
				if ( ! args.add?.length && ! args.remove?.length ) {
					throw new Error( 'update_dns needs records to `add` or `remove`.' );
				}
				return json(
					await domains.updateDns( args.domain, { add: args.add, remove: args.remove } )
				);
			default:
				return json(
					await domains.nameservers(
						args.domain,
						args.useWordPressComNameservers
							? 'wpcom'
							: required( args.nameservers, 'nameservers', 'set_nameservers' )
					)
				);
		}
	},
	{
		annotations: REMOTE_OVERWRITE,
		confirmation: async ( args ) => {
			const canGoOffline = __( 'This can take the site or its email offline.' );
			switch ( args.action ) {
				// Nothing is bought until the user checks out.
				case 'add':
					return undefined;
				case 'set_primary':
					return {
						question: sprintf(
							// translators: %1$s is a domain, %2$s a site's address.
							__( 'Make %1$s the primary domain of %2$s?' ),
							args.domain,
							args.remoteSite ?? ''
						),
					};
				case 'update_dns':
					return {
						// translators: %s is a domain.
						question: sprintf( __( 'Change the DNS records of %s?' ), args.domain ),
						details: [
							...( args.remove ?? [] ).map( ( { type, name, value } ) =>
								sprintf(
									// translators: %s is a DNS record, such as "A @ 192.0.2.1".
									__( 'Remove: %s' ),
									[ type, name, value ?? __( '(all)' ) ].join( ' ' )
								)
							),
							...( args.add ?? [] ).map( ( { type, name, value } ) =>
								sprintf(
									// translators: %s is a DNS record, such as "A @ 192.0.2.1".
									__( 'Add: %s' ),
									[ type, name, value ].join( ' ' )
								)
							),
							canGoOffline,
						],
					};
				default:
					return {
						// translators: %s is a domain.
						question: sprintf( __( 'Change the nameservers of %s?' ), args.domain ),
						details: [
							args.useWordPressComNameservers
								? __( 'WordPress.com’s nameservers' )
								: ( args.nameservers ?? [] ).join( ', ' ),
							canGoOffline,
						],
					};
			}
		},
		promptSnippet:
			'Put a domain in the WordPress.com cart for the user to buy, make it a site’s primary domain, or change its DNS records or nameservers.',
	}
);
