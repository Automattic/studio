import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const STAGING_PREFIX = '.studio-export-';

// The computer's name keeps us from judging a process of another computer on a shared drive.
function getHostPrefix(): string {
	return `${ STAGING_PREFIX }${ os.hostname().replace( /[^\w.-]/g, '_' ) }-`;
}

function isProcessGone( pid: number ): boolean {
	try {
		process.kill( pid, 0 );
		return false;
	} catch ( error ) {
		// EPERM means the process is still running but we cannot signal it.
		return ( error as NodeJS.ErrnoException ).code !== 'EPERM';
	}
}

async function removeAbandonedStagingDirectories( parent: string ): Promise< void > {
	const prefix = getHostPrefix();
	for ( const entry of await fs.readdir( parent, { withFileTypes: true } ) ) {
		if ( ! entry.isDirectory() || ! entry.name.startsWith( prefix ) ) continue;
		const pid = entry.name.slice( prefix.length ).match( /^(\d+)-[A-Za-z0-9]{6}$/ )?.[ 1 ];
		if ( pid && isProcessGone( Number( pid ) ) ) {
			await fs.rm( path.join( parent, entry.name ), { recursive: true, force: true } );
		}
	}
}

/**
 * Creates a folder in `parent` for an archive that is still being written, and removes the ones
 * that killed exports left there.
 */
export async function createStagingDirectory( parent: string ): Promise< string > {
	await removeAbandonedStagingDirectories( parent ).catch( ( error ) =>
		console.error( 'Failed to remove abandoned exports:', error )
	);
	return fs.mkdtemp( path.join( parent, `${ getHostPrefix() }${ process.pid }-` ) );
}
