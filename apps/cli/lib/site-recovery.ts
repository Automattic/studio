import { RECOVERY_HEADER } from '@studio/common/lib/php-error-recovery';
import { __ } from '@wordpress/i18n';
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

function getRecoveryProcessName( siteId: string ): string {
	return `${ RECOVERY_PROCESS_PREFIX }${ siteId }`;
}

async function isCliRecoveryRunning( siteId: string ): Promise< boolean > {
	return Boolean( await isProcessRunning( getRecoveryProcessName( siteId ) ) );
}

// A stale desktop record cannot establish ownership of a reused port.
export async function isDesktopRecoveryRunning( site: ConfigSite ): Promise< boolean > {
	if ( site.recoveryOwner !== 'desktop' ) {
		return false;
	}
	try {
		const response = await fetch( `http://127.0.0.1:${ site.port }/`, {
			method: 'HEAD',
			redirect: 'manual',
			signal: AbortSignal.timeout( 500 ),
		} );
		return response.headers.get( RECOVERY_HEADER ) === site.id;
	} catch {
		return false;
	}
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
	if ( ( await isCliRecoveryRunning( site.id ) ) || ( await isDesktopRecoveryRunning( site ) ) ) {
		return { state: 'recovery', running: true, recoveryError: site.recoveryError };
	}
	return { state: 'offline', running: false };
}

export async function startCliRecovery( site: ConfigSite, errorMessage: string ): Promise< void > {
	await stopProcess( getRecoveryProcessName( site.id ) );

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

async function requestDesktopRecoveryStop( siteId: string ): Promise< void > {
	await emitCliEvent( { event: SITE_EVENTS.RECOVERY_STOP, data: { siteId } } );
}

async function waitForPortRelease( site: ConfigSite ): Promise< void > {
	const deadline = Date.now() + DESKTOP_RECOVERY_STOP_TIMEOUT_MS;
	while ( Date.now() < deadline ) {
		if ( ! ( await isDesktopRecoveryRunning( site ) ) ) {
			return;
		}
		await delay( PORT_POLL_INTERVAL_MS );
	}
	throw new Error(
		__( 'The recovery listener did not stop. Close WordPress Studio and try again.' )
	);
}

/**
 * Stop every recovery listener Studio owns for this site: the CLI daemon process
 * and a desktop-owned error page still bound to the public port.
 */
export async function stopSiteRecovery( site: ConfigSite ): Promise< boolean > {
	const cliRecovery = await isCliRecoveryRunning( site.id );
	const desktopRecovery = await isDesktopRecoveryRunning( site );

	if ( cliRecovery ) {
		await stopProcess( getRecoveryProcessName( site.id ) );
	}

	if ( desktopRecovery ) {
		await requestDesktopRecoveryStop( site.id );
		await waitForPortRelease( site );
	}

	if ( cliRecovery || desktopRecovery || site.recoveryError || site.recoveryOwner ) {
		await writeRecoveryRecord( site.id, undefined );
		await emitCliEvent( { event: SITE_EVENTS.UPDATED, data: { siteId: site.id } } );
	}
	return cliRecovery || desktopRecovery;
}

export async function reconcileSiteRecovery( site: ConfigSite ): Promise< void > {
	const retryPid = process.env.STUDIO_RECOVERY_RETRY_PID;
	if ( retryPid ) {
		delete process.env.STUDIO_RECOVERY_RETRY_PID;
		const owner = await isProcessRunning( getRecoveryProcessName( site.id ) );
		if ( owner?.status !== 'online' || String( owner.pid ) !== retryPid ) {
			throw new Error( __( 'The site recovery session has ended.' ) );
		}
	}
	await stopSiteRecovery( site );
}
