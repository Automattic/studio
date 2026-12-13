import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { isPhpCommand, parseSshAddress } from './address';
import type { SshSite } from './descriptor';
import type { SshConnection } from './shell';

export function connection( site: Pick< SshSite, 'id' > & Partial< SshSite > ): SshConnection {
	const target = parseSshAddress( site.id );
	const php = site.php || 'php';
	if ( ! target || ! site.contentDir || ! isPhpCommand( php ) ) {
		throw new RemoteSiteError(
			__( 'Studio doesn’t know how to reach this site. Connect it again.' ),
			'ssh_probe'
		);
	}
	return { ...target, php, contentDir: site.contentDir, multisite: site.multisite };
}
