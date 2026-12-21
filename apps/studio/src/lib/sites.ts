import fs from 'fs';
import { listSites } from '@studio/common/sites/list';
import { isInErrorRecovery, stopErrorRecovery } from 'src/lib/php-error-recovery';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';
import { getSiteThumbnailPath } from 'src/storage/paths';
import type { SiteListItem } from '@studio/common/lib/cli-events';

/** The user's sites as the CLI reports them. */
export async function getSites(): Promise< SiteListItem[] > {
	const sites = await listSites( executeCliCommand );
	// A site serving a PHP-error page counts as running. The CLI reports recovery
	// itself; desktop recovery remains a fallback for older start failures.
	return sites.map( ( site ) =>
		isInErrorRecovery( site.id ) || site.state === 'recovery'
			? {
					...site,
					running: true,
					state: 'recovery',
					url: `http://localhost:${ site.port }`,
			  }
			: site
	);
}

export async function getSite( id: string ): Promise< SiteListItem | undefined > {
	return ( await getSites() ).find( ( site ) => site.id === id );
}

/** Drop the Studio-owned data of a site the CLI no longer knows. */
export async function forgetSite( id: string ): Promise< void > {
	// Releases the site's port and stops watching its deleted folder.
	await stopErrorRecovery( id );
	await fs.promises.rm( getSiteThumbnailPath( id ), { force: true } );
}

/**
 * Stop all running sites using the CLI `site stop --all` command.
 */
export async function stopAllServers( timeoutAfterMs?: number ) {
	let timeoutId: NodeJS.Timeout | undefined;

	return new Promise< void >( ( resolve ) => {
		const args = [ 'site', 'stop', '--all' ];
		const [ emitter, childProcess ] = executeCliCommand( args, { output: 'ignore' } );
		emitter.on( 'success', () => resolve() );
		emitter.on( 'failure', () => resolve() );
		emitter.on( 'error', () => resolve() );

		if ( timeoutAfterMs ) {
			timeoutId = setTimeout( () => {
				console.warn(
					`site stop --all command timed out after ${ timeoutAfterMs }ms. Killing process.`
				);
				childProcess.kill( 'SIGKILL' );
				resolve();
			}, timeoutAfterMs );
		}
	} ).finally( () => {
		if ( timeoutId ) {
			clearTimeout( timeoutId );
		}
	} );
}
