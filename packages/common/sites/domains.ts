import { z } from 'zod';
import {
	CliCommandError,
	runCliCommand,
	type ExecuteCliCommand,
} from '@studio/common/lib/cli-process';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import type { DomainAvailability, DomainOrder, SiteDomain } from '@studio/providers';

/**
 * WordPress.com domains, through the CLI's `studio domain` commands. Adding one fills the cart and
 * returns its checkout, which the user completes in a browser: nothing here pays.
 */

// What the apps' own UI records as the source of a domain it sold.
const SOURCE = 'studio-app';

const kindSchema = z.enum( [ 'register', 'transfer', 'connect' ] );

const availabilitySchema = z.object( {
	domain: z.string(),
	kinds: z.array( kindSchema ),
	price: z.string().optional(),
	renewalPrice: z.string().optional(),
	free: z.boolean().optional(),
	reason: z.string().optional(),
} );

const siteDomainSchema = z.object( {
	domain: z.string(),
	kind: z.enum( [ 'registration', 'connection', 'transfer', 'address' ] ),
	primary: z.boolean().optional(),
} );

const orderSchema = z.object( {
	domain: z.string(),
	kind: kindSchema,
	onItsOwn: z.boolean(),
	price: z.string().optional(),
	renewalPrice: z.string().optional(),
	free: z.boolean().optional(),
	checkoutUrl: z.string(),
} );

export type DomainCheckout = Omit< DomainOrder, 'site' >;

// The WordPress.com site, by its ID. Without one, `--path` names a folder that is never a site, so
// the CLI doesn't pick the site a folder is connected to and the domain is had on its own.
function siteArgs( remoteSiteId: number | undefined ): string[] {
	return remoteSiteId === undefined
		? [ '--path', getConfigDirectory() ]
		: [ '--remote-site', String( remoteSiteId ) ];
}

// Rejects with what the command reported, such as WordPress.com's reason, rather than its logs.
async function runDomainCommand< T >(
	executeCliCommand: ExecuteCliCommand,
	args: string[],
	schema: z.ZodType< T >
): Promise< T > {
	try {
		return await runCliCommand( executeCliCommand, [ 'domain', ...args ], schema, {
			logPrefix: 'domain',
		} );
	} catch ( error ) {
		if ( error instanceof CliCommandError && error.lastErrorMessage ) {
			throw new Error( error.lastErrorMessage );
		}
		throw error;
	}
}

// No domain or search starts with a dash, which the CLI would read as an option.
const positional = ( value: string ) => value.trim().replace( /^-+/, '' );

export function searchDomains(
	executeCliCommand: ExecuteCliCommand,
	query: string,
	remoteSiteId?: number
): Promise< DomainAvailability[] > {
	return runDomainCommand(
		executeCliCommand,
		[ 'search', positional( query ), ...siteArgs( remoteSiteId ), '--format', 'json' ],
		z.array( availabilitySchema )
	);
}

export async function listSiteDomains(
	executeCliCommand: ExecuteCliCommand,
	remoteSiteId: number
): Promise< Pick< SiteDomain, 'domain' | 'kind' | 'primary' >[] > {
	const { domains } = await runDomainCommand(
		executeCliCommand,
		[ 'list', ...siteArgs( remoteSiteId ), '--format', 'json' ],
		z.object( { domains: z.array( siteDomainSchema ) } )
	);
	return domains;
}

// Registers the domain: one already registered is transferred or connected in chat instead.
export function addDomainToCart(
	executeCliCommand: ExecuteCliCommand,
	domain: string,
	remoteSiteId?: number
): Promise< DomainCheckout > {
	return runDomainCommand(
		executeCliCommand,
		[
			'add',
			positional( domain ),
			...siteArgs( remoteSiteId ),
			'--no-open',
			'--source',
			SOURCE,
			'--format',
			'json',
		],
		orderSchema
	);
}
