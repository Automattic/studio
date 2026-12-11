import { updateConfig } from '@studio/common/lib/config/store';
import { __, sprintf } from '@wordpress/i18n';
import { updateDomainInHosts } from './hosts-file';
import { discardSiteDatabaseBackup, restoreSiteDatabase } from './site-address-migration';
import { stopWordPressServer } from './wordpress-server-manager';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export async function recoverSitePortChange( site: ConfigSite ) {
	const change = site.pendingPortChange;
	if ( ! change ) return;

	try {
		await stopWordPressServer( site.id );
		if ( change.database ) await restoreSiteDatabase( site, change.database );
		if ( change.hostsDomain !== undefined ) {
			await updateDomainInHosts( change.hostsDomain ?? undefined, site.customDomain, site.port );
		}
		await updateConfig( ( config ) => {
			const saved = config.sites.find( ( candidate ) => candidate.id === site.id );
			if ( saved ) delete saved.pendingPortChange;
		} );
	} catch ( error ) {
		const message = change.database
			? sprintf(
					/* translators: %s: path to the database backup. */
					__( 'Could not recover the previous site address. Database backup: %s' ),
					change.database.folder
			  )
			: __( 'Could not recover the previous site address.' );
		throw new LoggerError( message, error );
	}
	if ( change.database ) await discardSiteDatabaseBackup( change.database ).catch( console.error );
}
