/**
 * Hidden events command for Studio
 *
 * This command subscribes to CLI events and streams them back to Studio.
 * It's designed to be executed by Studio's main process and communicates via
 * stdout key-value pairs that Studio parses.
 */

import fs from 'fs';
import {
	AUTH_EVENTS,
	SITE_EVENTS,
	SNAPSHOT_EVENTS,
	SYNC_EVENTS,
	siteListItemSchema,
	socketEventSchema,
	SiteEvent,
	type SiteRuntimeState,
	SnapshotEvent,
	AuthEvent,
} from '@studio/common/lib/cli-events';
import { readConfig } from '@studio/common/lib/config/store';
import { isEmptyDir } from '@studio/common/lib/fs-utils';
import { sequential } from '@studio/common/lib/sequential';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __ } from '@wordpress/i18n';
import { removeSiteFromConfig } from 'cli/lib/cli-config/sites';
import {
	connectToDaemon,
	disconnectFromDaemon,
	EVENTS_SOCKET_PATHS,
	type EventsListener,
	getDaemonBus,
	mcpEventsSocketPath,
} from 'cli/lib/daemon-client';
import { getSiteListItem } from 'cli/lib/site-details';
import { getSiteRuntimeStates } from 'cli/lib/site-utils';
import { SocketServer } from 'cli/lib/socket';
import { RECOVERY_PROCESS_PREFIX } from 'cli/lib/site-recovery';
import { SITE_PROCESS_PREFIX } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const logger = new Logger< LoggerAction >();

function toSiteDetails( site: ConfigSite, state: SiteRuntimeState ) {
	const { running: _running, ...details } = getSiteListItem( site, state );
	return siteListItemSchema.omit( { running: true } ).parse( details );
}

const emitSiteEvent = sequential(
	async ( event: SITE_EVENTS, siteId: string, running?: boolean ): Promise< void > => {
		const cliConfig = await readConfig();
		const site = cliConfig.sites.find( ( s ) => s.id === siteId );
		const state =
			running === undefined
				? ( await getSiteRuntimeStates() ).get( siteId ) ?? 'offline'
				: running
				? 'online'
				: 'offline';
		const payload: SiteEvent = {
			event,
			siteId,
			running: state !== 'offline',
			site: site ? toSiteDetails( site, state ) : undefined,
		};

		logger.reportKeyValuePair( 'site-event', JSON.stringify( payload ) );
	}
);

async function emitAllSitesStatus(): Promise< void > {
	const cliConfig = await readConfig();
	for ( const site of cliConfig.sites ) {
		if ( site.path && ( await isEmptyDir( site.path ).catch( () => true ) ) ) {
			await removeSiteFromConfig( site.id );
			await emitSiteEvent( SITE_EVENTS.DELETED, site.id );
			continue;
		}
		await emitSiteEvent( SITE_EVENTS.UPDATED, site.id );
	}
}

async function emitAllSitesStopped(): Promise< void > {
	const cliConfig = await readConfig();
	for ( const site of cliConfig.sites ) {
		const payload: SiteEvent = {
			event: SITE_EVENTS.UPDATED,
			siteId: site.id,
			running: false,
			site: toSiteDetails( site, 'offline' ),
		};
		logger.reportKeyValuePair( 'site-event', JSON.stringify( payload ) );
	}
}

function emitAuthEvent( event: AUTH_EVENTS, token?: AuthEvent[ 'token' ] ): void {
	const payload: AuthEvent = { event, token };
	logger.reportKeyValuePair( 'auth-event', JSON.stringify( payload ) );
}

const emitDeletedAllSnapshotsEvent = sequential(
	async ( event: SNAPSHOT_EVENTS.DELETED_ALL ): Promise< void > => {
		const payload: SnapshotEvent = { event };
		logger.reportKeyValuePair( 'snapshot-event', JSON.stringify( payload ) );
	}
);

const emitSingleSnapshotEvent = sequential(
	async (
		event: SNAPSHOT_EVENTS.CREATED | SNAPSHOT_EVENTS.UPDATED | SNAPSHOT_EVENTS.DELETED,
		snapshotUrl: string
	): Promise< void > => {
		const cliConfig = await readConfig();

		const snapshot = cliConfig.snapshots.find( ( s ) => s.url === snapshotUrl );
		const payload: SnapshotEvent = {
			event,
			snapshotUrl,
			snapshot: snapshot ?? undefined,
		};
		logger.reportKeyValuePair( 'snapshot-event', JSON.stringify( payload ) );
	}
);

export async function runCommand( listener: EventsListener = 'desktop' ): Promise< void > {
	const socketPath = listener === 'mcp' ? mcpEventsSocketPath() : EVENTS_SOCKET_PATHS[ listener ];
	const eventsSocketServer = new SocketServer( socketPath, 2500 );
	eventsSocketServer.on( 'message', ( { message: packet } ) => {
		try {
			const parsed = socketEventSchema.parse( packet );

			switch ( parsed.event ) {
				case AUTH_EVENTS.LOGIN:
				case AUTH_EVENTS.LOGOUT:
					void emitAuthEvent( parsed.event, parsed.data.token );
					break;

				case SNAPSHOT_EVENTS.CREATED:
				case SNAPSHOT_EVENTS.UPDATED:
				case SNAPSHOT_EVENTS.DELETED:
					void emitSingleSnapshotEvent( parsed.event, parsed.data.snapshotUrl );
					break;

				case SNAPSHOT_EVENTS.DELETED_ALL:
					void emitDeletedAllSnapshotsEvent( parsed.event );
					break;

				case SITE_EVENTS.CREATED:
				case SITE_EVENTS.UPDATED:
				case SITE_EVENTS.DELETED:
				case SITE_EVENTS.OPERATIONS_CHANGED:
				case SITE_EVENTS.RECOVERY_STOP:
					void emitSiteEvent( parsed.event, parsed.data.siteId );
					break;

				case SYNC_EVENTS.ACTIVITY:
					logger.reportKeyValuePair( 'sync-event', JSON.stringify( parsed.data ) );
					break;
			}
		} catch ( error ) {
			// Do nothing
		}
	} );

	async function cleanup() {
		await eventsSocketServer.close();

		try {
			await disconnectFromDaemon();
		} catch ( err ) {
			// Do nothing
		}

		process.exit();
	}

	process.on( 'SIGINT', () => void cleanup() );
	process.on( 'SIGTERM', () => void cleanup() );
	if ( listener === 'mcp' ) {
		// Forked by `studio mcp`: stop with it.
		process.on( 'disconnect', () => void cleanup() );
	}

	// Remove any stale socket from a previous session. Each Studio app is single-instance,
	// so an existing socket for this listener belongs to a dead session and must be replaced.
	if ( process.platform !== 'win32' ) {
		try {
			fs.unlinkSync( socketPath );
		} catch ( err ) {
			// ENOENT is fine — socket didn't exist. Any other error is unexpected but non-fatal.
		}
	}

	try {
		await eventsSocketServer.listen();
	} catch ( error ) {
		console.error( 'Failed to bind to events socket', error );

		await cleanup();
		return;
	}

	logger.reportStart( LoggerAction.START_DAEMON, __( 'Connecting to process daemon…' ) );
	await connectToDaemon();
	logger.reportSuccess( __( 'Connected to process daemon' ) );

	// Subscribed before the status sweep, so a site that starts or stops after
	// the sweep reads it still gets an event. Events are sequential, so the
	// later one lands last.
	const bus = await getDaemonBus();

	// Subscribe to IPC events from site processes. We treat a `result` message with no return value
	// (undefined) as a signal that a void-returning IPC command completed (e.g. `start-server`).
	// Commands that return a value (e.g. `stop-server`, `wp-cli-command`) must not be treated as
	// "server is running" based on their `result` messages.
	bus.on( 'process-message', ( message ) => {
		if ( ! message.process.name.startsWith( SITE_PROCESS_PREFIX ) ) {
			return;
		}

		if ( message.raw.topic === 'result' && message.raw.result === undefined ) {
			const siteId = message.process.name.replace( SITE_PROCESS_PREFIX, '' );
			void emitSiteEvent( SITE_EVENTS.UPDATED, siteId, true );
		}
	} );

	// Subscribe to process manager daemon events for site processes. All events are mapped to 'site-updated'.
	bus.on( 'process-event', ( event ) => {
		if ( ! event.process.name.startsWith( SITE_PROCESS_PREFIX ) ) {
			return;
		}

		if ( event.event !== 'online' ) {
			const siteId = event.process.name.replace( SITE_PROCESS_PREFIX, '' );
			void emitSiteEvent( SITE_EVENTS.UPDATED, siteId, false );
		}
	} );

	bus.on( 'process-event', ( event ) => {
		if ( ! event.process.name.startsWith( RECOVERY_PROCESS_PREFIX ) ) {
			return;
		}
		const siteId = event.process.name.replace( RECOVERY_PROCESS_PREFIX, '' );
		void emitSiteEvent( SITE_EVENTS.UPDATED, siteId );
	} );

	bus.on( 'daemon-kill', () => {
		void emitAllSitesStopped();
	} );

	await emitAllSitesStatus();
}

export async function commandHandler( listener?: EventsListener ) {
	try {
		await runCommand( listener );
	} catch ( error ) {
		if ( error instanceof LoggerError ) {
			logger.reportError( error );
		} else {
			const loggerError = new LoggerError( __( 'Events watcher failed' ), error );
			logger.reportError( loggerError );
		}
	}
}
