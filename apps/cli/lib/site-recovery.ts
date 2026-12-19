import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { SITE_EVENTS, type SiteRuntimeState } from '@studio/common/lib/cli-events';
import { updateConfig } from '@studio/common/lib/config/store';
import { emitCliEvent, isProcessRunning, startProcess, stopProcess } from 'cli/lib/daemon-client';
import { subscribeForReadyOrExit } from 'cli/lib/wordpress-server-manager';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export const RECOVERY_PROCESS_PREFIX = 'studio-recovery-';

const RECOVERY_CHILD_PATH = path.resolve( import.meta.dirname, 'php-error-recovery-child.mjs' );
const DESKTOP_RECOVERY_STOP_TIMEOUT_MS = 5000;
const PORT_POLL_INTERVAL_MS = 50;

export function getRecoveryProcessName( siteId: string ): string {
	return `${ RECOVERY_PROCESS_PREFIX }${ siteId }`;
}

export async function isCliRecoveryRunning( siteId: string ): Promise< boolean > {
	return Boolean( await isProcessRunning( getRecoveryProcessName( siteId ) ) );
}

function isPortOpen( port: number ): Promise< boolean > {
	return new Promise( ( resolve ) => {
		const socket = net.connect( { port, host: '127.0.0.1' } );
		socket.setTimeout( 300 );
		socket.once( 'connect', () => {
			socket.destroy();
			resolve( true );
		} );
		socket.once( 'timeout', () => {
			socket.destroy();
			resolve( false );
		} );
		socket.once( 'error', () => {
			resolve( false );
		} );
	} );
}

async function writeRecoveryRecord(
	siteId: string,
	record: { error: string; owner: 'cli' | 'desktop' } | undefined
): Promise< void > {
	await updateConfig( ( config ) => {
		const site = config.sites.find( ( candidate ) => candidate.id === siteId );
		if ( ! site ) {
			return;
		}
		if ( record ) {
			site.recoveryError = record.error;
			site.recoveryOwner = record.owner;
		} else {
			delete site.recoveryError;
			delete site.recoveryOwner;
		}
	} );
}

export async function getSiteRuntimeState( site: ConfigSite ): Promise< {
	state: SiteRuntimeState;
	running: boolean;
	recoveryError?: string;
} > {
	if ( await isCliRecoveryRunning( site.id ) ) {
		return {
			state: 'recovery',
			running: true,
			recoveryError: site.recoveryError,
		};
	}

	if ( site.recoveryOwner === 'desktop' && ( await isPortOpen( site.port ) ) ) {
		return {
			state: 'recovery',
			running: true,
			recoveryError: site.recoveryError,
		};
	}

	if ( site.recoveryOwner || site.recoveryError ) {
		await writeRecoveryRecord( site.id, undefined );
	}

	return { state: 'offline', running: false };
}

export async function startCliRecovery( site: ConfigSite, errorMessage: string ): Promise< void > {
	await stopCliRecovery( site.id );

	const processName = getRecoveryProcessName( site.id );
	const readyOrExit = await subscribeForReadyOrExit( processName );
	try {
		const processDesc = await startProcess( processName, RECOVERY_CHILD_PATH, {
			env: {
				...process.env,
				STUDIO_RECOVERY_SITE_ID: site.id,
				STUDIO_RECOVERY_SITE_PATH: site.path,
				STUDIO_RECOVERY_SITE_PORT: String( site.port ),
				STUDIO_RECOVERY_ERROR: errorMessage,
			},
		} );
		await readyOrExit.waitFor( processDesc.pmId );
		await writeRecoveryRecord( site.id, { error: errorMessage, owner: 'cli' } );
		await emitCliEvent( { event: SITE_EVENTS.UPDATED, data: { siteId: site.id } } );
	} catch ( error ) {
		await stopProcess( processName ).catch( () => undefined );
		await writeRecoveryRecord( site.id, undefined );
		throw error;
	} finally {
		readyOrExit.dispose();
	}
}

export async function stopCliRecovery( siteId: string ): Promise< void > {
	if ( await isCliRecoveryRunning( siteId ) ) {
		await stopProcess( getRecoveryProcessName( siteId ) );
	}
}

async function requestDesktopRecoveryStop( siteId: string ): Promise< void > {
	await emitCliEvent( { event: SITE_EVENTS.RECOVERY_STOP, data: { siteId } } );
}

async function waitForPortRelease( port: number ): Promise< void > {
	const deadline = Date.now() + DESKTOP_RECOVERY_STOP_TIMEOUT_MS;
	while ( Date.now() < deadline ) {
		if ( ! ( await isPortOpen( port ) ) ) {
			return;
		}
		await delay( PORT_POLL_INTERVAL_MS );
	}
}

/**
 * Stop every recovery listener Studio owns for this site: the CLI daemon process
 * and a desktop-owned error page still bound to the public port.
 */
export async function stopSiteRecovery( site: ConfigSite ): Promise< boolean > {
	const cliRecovery = await isCliRecoveryRunning( site.id );
	const desktopRecovery = site.recoveryOwner === 'desktop';

	if ( cliRecovery ) {
		await stopCliRecovery( site.id );
	}

	if ( desktopRecovery ) {
		await requestDesktopRecoveryStop( site.id );
		await waitForPortRelease( site.port );
	}

	if ( cliRecovery || desktopRecovery || site.recoveryError || site.recoveryOwner ) {
		await writeRecoveryRecord( site.id, undefined );
		await emitCliEvent( { event: SITE_EVENTS.UPDATED, data: { siteId: site.id } } );
	}
	return cliRecovery || desktopRecovery;
}

export async function reconcileSiteRecovery( site: ConfigSite ): Promise< void > {
	await stopSiteRecovery( site );
}
