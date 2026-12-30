import { __ } from '@wordpress/i18n';
import {
	domainsConfig,
	formatOption,
	remote,
	remoteSiteOption,
	renderTable,
	resolveDomainSite,
	runAndPrint,
	wpcomDomains,
} from 'cli/lib/domains';
import { StudioArgv } from 'cli/types';
import type { DomainSite, SiteDomain } from '@studio/providers';

function kindLabel( kind: SiteDomain[ 'kind' ] ): string {
	switch ( kind ) {
		case 'registration':
			return __( 'Registered' );
		case 'connection':
			return __( 'Connected' );
		case 'transfer':
			return __( 'Transferring' );
		case 'address':
			return __( 'Site address' );
	}
}

const yesNo = ( value: boolean | undefined ) =>
	value === undefined ? '' : value ? __( 'Yes' ) : __( 'No' );

export async function runCommand( options: {
	remoteSite?: string;
	sitePath: string;
	all?: boolean;
} ): Promise< { site?: DomainSite; domains: SiteDomain[] } > {
	const config = await domainsConfig();
	const site = options.all
		? undefined
		: await resolveDomainSite( config, options.sitePath, options.remoteSite, {
				required: false,
		  } );
	const domains = await remote( __( 'Failed to load domains' ), () =>
		wpcomDomains.list( config, site )
	);
	return { ...( site && { site } ), domains };
}

function render( { site, domains }: { site?: DomainSite; domains: SiteDomain[] } ): string {
	if ( ! domains.length ) {
		return __( 'No domains found.' );
	}
	const expires = ( domain: SiteDomain ) => domain.expires?.slice( 0, 10 ) ?? '';
	if ( ! site ) {
		return renderTable(
			[ __( 'Domain' ), __( 'Site' ), __( 'Type' ), __( 'Expires' ), __( 'Status' ) ],
			domains.map( ( domain ) => [
				domain.domain,
				domain.site?.url.replace( /^https?:\/\//, '' ) ?? '',
				kindLabel( domain.kind ),
				expires( domain ),
				domain.status ?? '',
			] )
		);
	}
	return renderTable(
		[
			__( 'Domain' ),
			__( 'Type' ),
			__( 'Primary' ),
			__( 'Expires' ),
			__( 'Auto-renew' ),
			__( 'Points to site' ),
		],
		domains.map( ( domain ) => [
			domain.domain,
			kindLabel( domain.kind ),
			domain.primary ? __( 'Yes' ) : '',
			expires( domain ),
			domain.kind === 'address' ? '' : yesNo( domain.autoRenew ),
			domain.kind === 'address' ? '' : yesNo( domain.pointsToSite ),
		] )
	);
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'list',
		describe: __( 'List the domains of a WordPress.com site, or of your whole account' ),
		builder: ( yargs ) =>
			yargs
				.option( 'remote-site', remoteSiteOption )
				.option( 'all', {
					type: 'boolean',
					default: false,
					description: __( 'List every domain of your WordPress.com account' ),
				} )
				.option( 'format', formatOption ),
		handler: async ( argv ) => {
			await runAndPrint(
				argv.format,
				__( 'Failed to load domains' ),
				() =>
					runCommand( {
						remoteSite: argv.remoteSite,
						sitePath: argv.path,
						all: argv.all,
					} ),
				render
			);
		},
	} );
