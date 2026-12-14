import { openLiveSite as openOver } from './live-site';
import { openSsh, studioWpCliPhar, type SshConnection } from './shell';
import type { LiveSiteAccess } from '../types';

export { isCoreFile, serverPath } from './live-site';

// Opens the site over this computer's `ssh`, with the WP-CLI of this Studio.
export async function openLiveSite( site: SshConnection, url: string ): Promise< LiveSiteAccess > {
	const ssh = await openSsh( site );
	const wpCli = await studioWpCliPhar().catch( async ( error ) => {
		await ssh.close();
		throw error;
	} );
	const live = await openOver( site, url, { ssh, wpCli } );
	return {
		...live,
		files: {
			...live.files,
			// pi's file tools read a Buffer.
			read: async ( file ) => {
				const bytes = await live.files.read( file );
				return Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
			},
		},
	};
}
