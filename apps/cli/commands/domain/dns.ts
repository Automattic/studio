import { __, sprintf } from '@wordpress/i18n';
import {
	domainsConfig,
	formatOption,
	remote,
	runAndPrint,
	renderTable,
	wpcomDomains,
	type OutputFormat,
} from 'cli/lib/domains';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { StudioArgv } from 'cli/types';
import type { DnsChanges, DnsRecord, DomainNameservers } from '@studio/providers';

const RECORD_TYPES = [ 'A', 'AAAA', 'ALIAS', 'CNAME', 'MX', 'NS', 'TXT' ] as const;

function recordsTable( records: DnsRecord[] ): string {
	return renderTable(
		[ __( 'Type' ), __( 'Name' ), __( 'Value' ), __( 'TTL' ) ],
		records.map( ( record ) => [
			record.type,
			record.name,
			record.managed
				? __( '(set by WordPress.com)' )
				: [ record.priority, record.value ].filter( ( part ) => part !== undefined ).join( ' ' ),
			record.ttl === undefined ? '' : String( record.ttl ),
		] )
	);
}

export async function listRecords( domain: string ): Promise< DnsRecord[] > {
	const config = await domainsConfig();
	return remote( __( 'Failed to load DNS records' ), () => wpcomDomains.dns( config, domain ) );
}

/**
 * Changes a domain's records and returns them, with its nameservers when they aren't
 * WordPress.com's: the records do nothing until the domain uses them.
 */
export async function updateRecords(
	domain: string,
	changes: DnsChanges
): Promise< { records: DnsRecord[]; nameservers?: DomainNameservers } > {
	const config = await domainsConfig();
	const records = await remote( __( 'Failed to update DNS records' ), () =>
		wpcomDomains.updateDns( config, domain, changes )
	);
	await recordTracksEvent( TRACKS_EVENTS.DOMAIN_CHANGE, {
		action: 'dns',
		added: changes.add?.length ?? 0,
		removed: changes.remove?.length ?? 0,
	} );
	const nameservers = await wpcomDomains.nameservers( config, domain ).catch( () => undefined );
	return { records, ...( nameservers && ! nameservers.usesProvider && { nameservers } ) };
}

function update(
	argv: { domain: string; format: OutputFormat },
	changes: DnsChanges
): Promise< void > {
	return runAndPrint(
		argv.format,
		__( 'Failed to update DNS records' ),
		() => updateRecords( argv.domain, changes ),
		( { records, nameservers } ) =>
			[
				recordsTable( records ),
				nameservers &&
					sprintf(
						__(
							'%1$s uses the nameservers %2$s, so these records take effect only once it uses WordPress.com’s: `studio domain nameservers %1$s --wpcom`.'
						),
						argv.domain,
						nameservers.current.join( ', ' )
					),
			]
				.filter( Boolean )
				.join( '\n' )
	);
}

const domainPositional = {
	type: 'string',
	demandOption: true,
	description: __( 'The domain, such as example.com' ),
} as const;

const typePositional = {
	type: 'string',
	choices: RECORD_TYPES,
	coerce: ( type: string ) => type.toUpperCase(),
	demandOption: true,
	description: __( 'The record type' ),
} as const;

const namePositional = {
	type: 'string',
	demandOption: true,
	description: __( 'The name: @ for the domain itself, or a subdomain such as www' ),
} as const;

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command(
		'dns',
		__( 'Show and change the DNS records of a domain on WordPress.com' ),
		( dnsYargs ) =>
			dnsYargs
				.command( {
					command: 'list <domain>',
					describe: __( 'Show the DNS records of a domain' ),
					builder: ( yargs ) =>
						yargs.positional( 'domain', domainPositional ).option( 'format', formatOption ),
					handler: async ( argv ) => {
						await runAndPrint(
							argv.format,
							__( 'Failed to load DNS records' ),
							() => listRecords( argv.domain ),
							recordsTable
						);
					},
				} )
				.command( {
					command: 'add <domain> <type> <name> <value>',
					describe: __( 'Add a DNS record, such as one a host asks for' ),
					builder: ( yargs ) =>
						yargs
							.positional( 'domain', domainPositional )
							.positional( 'type', typePositional )
							.positional( 'name', namePositional )
							.positional( 'value', {
								type: 'string',
								demandOption: true,
								description: __( 'The value: an address, a hostname or text' ),
							} )
							.option( 'ttl', {
								type: 'number',
								description: __( 'Seconds resolvers keep the record, from 300 to 86400' ),
							} )
							.option( 'priority', {
								type: 'number',
								description: __( 'The priority of an MX record' ),
							} )
							.option( 'format', formatOption ),
					handler: async ( argv ) => {
						await update( argv, {
							add: [
								{
									type: argv.type,
									name: argv.name,
									value: argv.value,
									ttl: argv.ttl,
									priority: argv.priority ?? ( argv.type === 'MX' ? 10 : undefined ),
								},
							],
						} );
					},
				} )
				.command( {
					command: 'remove <domain> <type> <name> [value]',
					describe: __(
						'Remove DNS records: the one with this value, or every record of this type and name'
					),
					builder: ( yargs ) =>
						yargs
							.positional( 'domain', domainPositional )
							.positional( 'type', typePositional )
							.positional( 'name', namePositional )
							.positional( 'value', {
								type: 'string',
								description: __( 'The value of the record to remove' ),
							} )
							.option( 'format', formatOption ),
					handler: async ( argv ) => {
						await update( argv, {
							remove: [ { type: argv.type, name: argv.name, value: argv.value } ],
						} );
					},
				} )
				.demandCommand( 1, __( 'You must provide a valid dns command' ) )
				.option( 'path', { hidden: true } ),
		() => undefined
	);
