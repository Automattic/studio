import { killChild } from '@studio/common/lib/cli-process';
import {
	CANCEL_SYNC_MESSAGE,
	isSyncCancelledError,
	SyncCancelledError,
} from '@studio/common/lib/sync/cancel';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { PullSyncOptions, PushSyncOptions } from '@studio/common/types/sync';
import type { SitesProviderId } from '@studio/providers';

// A connected site on a provider, as push and pull name it.
export type RemoteSiteRef = { provider: SitesProviderId; id: string | number };

// `skipCheckpoint` pulls without saving a "Before pull" checkpoint, into a site just created for it.
export type PullSiteOptions = PullSyncOptions & { skipCheckpoint?: boolean };

// WordPress.com sites go by their id; others by the provider's name and the site's id.
function remoteSiteArg( { provider, id }: RemoteSiteRef ): string {
	return provider === 'wpcom' ? String( id ) : `${ provider }:${ id }`;
}

// Syncs run as CLI commands, which publish their progress as sync activity events.

function runSyncCommand(
	executeCliCommand: ExecuteCliCommand,
	args: string[],
	signal: AbortSignal | undefined
): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		if ( signal?.aborted ) {
			reject( new SyncCancelledError() );
			return;
		}

		const [ emitter, child ] = executeCliCommand( args, { output: 'capture' } );

		// Only asks: the CLI stops if the sync is still safe to stop (`exitOnCancel`), and
		// otherwise finishes, so the outcome is whatever the command does next.
		let cancelRequested = false;
		const cancel = () => {
			cancelRequested = true;
			try {
				if ( child.connected ) {
					child.send( CANCEL_SYNC_MESSAGE );
				} else {
					killChild( child, { force: false } );
				}
			} catch ( error ) {
				console.error( 'Failed to stop the CLI process for', args[ 0 ], error );
				reject( new SyncCancelledError() );
			}
		};
		signal?.addEventListener( 'abort', cancel, { once: true } );
		const settle = ( run: () => void ) => {
			signal?.removeEventListener( 'abort', cancel );
			run();
		};

		emitter.on( 'success', () => settle( resolve ) );
		emitter.on( 'failure', ( { error } ) =>
			settle( () => reject( cancelRequested ? new SyncCancelledError() : error ) )
		);
		emitter.on( 'error', ( { error } ) => settle( () => reject( error ) ) );
	} );
}

export function pushSite(
	executeCliCommand: ExecuteCliCommand,
	siteFolder: string,
	remote: RemoteSiteRef,
	options?: PushSyncOptions,
	signal?: AbortSignal
): Promise< void > {
	return runSyncCommand(
		executeCliCommand,
		[
			'push',
			'--path',
			siteFolder,
			'--remote-site',
			remoteSiteArg( remote ),
			'--options',
			( options?.optionsToSync?.length ? options.optionsToSync : [ 'all' ] ).join( ',' ),
			...( options?.specificSelectionPaths?.length
				? [ '--include-only', ...options.specificSelectionPaths ]
				: [] ),
		],
		signal
	);
}

export function pullSite(
	executeCliCommand: ExecuteCliCommand,
	siteFolder: string,
	remote: RemoteSiteRef,
	options?: PullSiteOptions,
	signal?: AbortSignal
): Promise< void > {
	return runSyncCommand(
		executeCliCommand,
		[
			'pull',
			'--path',
			siteFolder,
			'--remote-site',
			remoteSiteArg( remote ),
			'--options',
			( options?.optionsToSync?.length ? options.optionsToSync : [ 'all' ] ).join( ',' ),
			// Pass each backup node id as its own argv value — ids can contain
			// commas (e.g. themes `cjE6,ZjE6Lw==`), so a join/split would corrupt them.
			...( options?.includePathList?.length
				? [ '--include-path-list', ...options.includePathList ]
				: [] ),
			// The same picks as paths, for the Reprint pull.
			...( options?.onlyPaths ?? [] ).flatMap( ( onlyPath ) => [ '--only', onlyPath ] ),
			...( options?.skipCheckpoint ? [ '--no-checkpoint' ] : [] ),
		],
		signal
	);
}

export type SyncResult = { cancelled: boolean };

/**
 * Runs pushes and pulls so the host can cancel one by site and remote site. A cancel resolves
 * `{ cancelled: true }` rather than rejecting, since it's an intentional stop and not a failure.
 */
export function createSyncRunner( execute: ExecuteCliCommand ) {
	const controllers = new Map< string, AbortController >();
	const key = ( siteId: string, remoteSiteId: string | number ) => `${ siteId }-${ remoteSiteId }`;

	async function run(
		siteId: string,
		remoteSiteId: string | number,
		sync: ( signal: AbortSignal ) => Promise< void >
	): Promise< SyncResult > {
		const id = key( siteId, remoteSiteId );
		const controller = new AbortController();
		controllers.set( id, controller );
		try {
			await sync( controller.signal );
			return { cancelled: false };
		} catch ( error ) {
			if ( isSyncCancelledError( error ) ) {
				return { cancelled: true };
			}
			throw error;
		} finally {
			if ( controllers.get( id ) === controller ) {
				controllers.delete( id );
			}
		}
	}

	return {
		push: (
			siteId: string,
			sitePath: string,
			remote: RemoteSiteRef,
			options?: PushSyncOptions
		): Promise< SyncResult > =>
			run( siteId, remote.id, ( signal ) =>
				pushSite( execute, sitePath, remote, options, signal )
			),
		pull: (
			siteId: string,
			sitePath: string,
			remote: RemoteSiteRef,
			options?: PullSiteOptions
		): Promise< SyncResult > =>
			run( siteId, remote.id, ( signal ) =>
				pullSite( execute, sitePath, remote, options, signal )
			),
		cancel: ( siteId: string, remoteSiteId: string | number ): void => {
			controllers.get( key( siteId, remoteSiteId ) )?.abort();
		},
	};
}
