import { forgetRejectedConfig, readFreshProviderConfig } from '@studio/common/lib/provider-config';
import {
	getProvider,
	getProviderSites,
	parseRemoteSite,
	type RemoteCheckpoint,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import {
	connectedSites,
	chooseConnectedSite,
	findRemoteSite,
	resolveFormConnectedSite,
} from 'cli/lib/sync-site-picker';
import { Logger, LoggerError } from 'cli/logger';
import type { SyncCommandLoggerAction } from '@studio/common/logger-actions';

export function describeContents( { contents }: RemoteCheckpoint ): string {
	const labels = {
		database: __( 'Database' ),
		plugins: __( 'Plugins' ),
		themes: __( 'Themes' ),
		'drop-in': __( 'Database drop-in' ),
	};
	return contents.map( ( item ) => labels[ item ] ).join( ', ' ) || __( 'Nothing to restore' );
}

export function remoteCheckpoints( value: string ) {
	const { provider, identifier } = parseRemoteSite( value );
	const services = getProviderServices( provider );
	const checkpoints = services.sites?.checkpoints;
	if ( ! checkpoints ) {
		throw new LoggerError(
			sprintf(
				/* translators: %s: a hosting provider’s name */
				__( '%s does not support server checkpoints.' ),
				getProvider( provider ).label
			)
		);
	}
	return {
		provider,
		checkpoints,
		async resolve( site: Awaited< ReturnType< typeof getSiteByFolder > > ) {
			return forgetRejectedConfig( provider, async () => {
				const config = await readFreshProviderConfig( services );
				if ( getProviderSites( provider ).connect ) {
					const { site: remote } = await resolveFormConnectedSite(
						provider,
						site.id,
						identifier,
						new Logger< SyncCommandLoggerAction >()
					);
					return { config, remote };
				}
				const connected = await connectedSites( provider, site.id );
				if ( ! identifier && connected.length ) {
					return { config, remote: ( await chooseConnectedSite( provider, connected ) ).site };
				}
				const remote =
					identifier && findRemoteSite( await services.sites!.list( config ), identifier );
				if ( ! remote ) {
					throw new LoggerError( __( 'Choose a connected site with --remote-site.' ) );
				}
				return { config, remote };
			} );
		},
	};
}
