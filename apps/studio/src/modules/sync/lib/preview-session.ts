import { createHash } from 'node:crypto';
import { app, session } from 'electron';
import { sshAgentHost } from '@studio/common/lib/ssh-agent-host';
import { parseRemoteSite } from '@studio/providers';
import { openSiteAddress, startPreviewProxy } from '@studio/providers/services';

const partitions = new Map< string, Promise< string | null > >();

async function findSshSite( remoteSite: string ) {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	return provider === 'ssh' && identifier ? sshAgentHost.findSite( identifier ) : undefined;
}

/** Lets this computer's browsers open a live site, also one that only its server can open. */
export async function openLiveSiteAddress( remoteSite: string ): Promise< void > {
	const site = await findSshSite( remoteSite );
	if ( site ) {
		await openSiteAddress( site );
	}
}

async function open( remoteSite: string ): Promise< string | null > {
	const site = await findSshSite( remoteSite );
	const proxy = site && ( await startPreviewProxy( site ) );
	if ( ! proxy ) {
		return null;
	}
	app.on( 'login', ( event, _contents, _details, { isProxy, host, port }, signIn ) => {
		if ( isProxy && host === '127.0.0.1' && port === proxy.port ) {
			event.preventDefault();
			signIn( proxy.username, proxy.password );
		}
	} );
	// Its own, so the site shares neither cookies nor its address with a local site.
	const id = createHash( 'sha256' ).update( remoteSite ).digest( 'hex' ).slice( 0, 12 );
	const partition = `persist:site-preview-${ id }`;
	await session.fromPartition( partition ).setProxy( {
		mode: 'fixed_servers',
		proxyRules: `http=127.0.0.1:${ proxy.port }`,
		// Chromium never sends localhost to a proxy otherwise.
		proxyBypassRules: '<-loopback>',
	} );
	return partition;
}

/**
 * The browser session that shows a live site only its server can open, whose requests go through
 * SSH, or null for a site that any session can show.
 */
export function openPreviewSession( remoteSite: string ): Promise< string | null > {
	let partition = partitions.get( remoteSite );
	if ( ! partition ) {
		partition = open( remoteSite );
		partitions.set( remoteSite, partition );
		partition.catch( () => partitions.delete( remoteSite ) );
	}
	return partition;
}
