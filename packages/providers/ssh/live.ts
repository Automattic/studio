import { openLiveSite as openOver } from './live-site';
import { openSsh, studioWpCliPhar, type SshConnection } from './shell';
import type { LiveSiteAccess, LiveSiteOpenOptions } from '../types';

export { isCoreFile, serverPath } from './live-site';
export { expandBraces } from './posix';

// Opens the site over this computer's `ssh`, with the WP-CLI of this Studio, on a connection that
// stays open after the turn for the next one.
export async function openLiveSite(
	site: SshConnection,
	url: string,
	{ onConnecting }: LiveSiteOpenOptions = {}
): Promise< LiveSiteAccess > {
	const ssh = await openSsh( site, { keep: true, onConnecting } );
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
			read: async ( file, write ) => {
				const bytes = await live.files.read( file, write );
				return Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
			},
		},
	};
}
