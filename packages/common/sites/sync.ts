import { z } from 'zod';
import { cliResultMessageSchema, killChild } from '@studio/common/lib/cli-process';
import {
	CANCEL_SYNC_MESSAGE,
	isSyncCancelledError,
	PREVIEW_SYNC_ID,
	SyncCancelledError,
} from '@studio/common/lib/sync/cancel';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { PullSyncOptions, PushSyncOptions } from '@studio/common/types/sync';
import type { SitesProviderId } from '@studio/providers';

// A connected site on a provider, as push and pull name it.
export type RemoteSiteRef = { provider: SitesProviderId; id: string | number };

// WordPress.com sites go by their id; others by the provider's name and the site's id.
function remoteSiteArg( { provider, id }: RemoteSiteRef ): string {
	return provider === 'wpcom' ? String( id ) : `${ provider }:${ id }`;
}

// Syncs run as CLI commands, which publish their progress as sync activity events.

// `onMessage` gets what the command sends its host: its progress, and the result it reports.
export function runSyncCommand(
	executeCliCommand: ExecuteCliCommand,
	args: string[],
	signal: AbortSignal | undefined,
	onMessage?: ( message: unknown ) => void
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

		if ( onMessage ) {
			emitter.on( 'data', ( { data } ) => onMessage( data ) );
		}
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
	options?: PullSyncOptions,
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
		],
		signal
	);
}

export type SyncResult = { cancelled: boolean };

const previewResultSchema = z.object( { name: z.string().optional(), url: z.string() } );

// Creates or updates a preview through the CLI, so the host can cancel it the same way as a push.
export async function previewSite(
	executeCliCommand: ExecuteCliCommand,
	siteFolder: string,
	hostname?: string,
	name?: string,
	liveSite?: string,
	signal?: AbortSignal
): Promise< { url: string } > {
	const args = [
		...( hostname
			? [ 'preview', 'update', '--path', siteFolder, hostname ]
			: [ 'preview', 'create', '--path', siteFolder, ...( name ? [ '--name', name ] : [] ) ] ),
		...( liveSite !== undefined ? [ '--live-site', liveSite ] : [] ),
	];
	let result: z.infer< typeof previewResultSchema > | undefined;
	await runSyncCommand( executeCliCommand, args, signal, ( data ) => {
		const message = cliResultMessageSchema.safeParse( data );
		if ( message.success ) {
			const parsed = previewResultSchema.safeParse( message.data.value );
			if ( parsed.success ) {
				result = parsed.data;
			}
		}
	} );
	if ( ! result ) {
		throw new Error( `\`studio ${ args.slice( 0, 2 ).join( ' ' ) }\` reported no result.` );
	}
	return { url: result.url };
}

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
			options?: PullSyncOptions
		): Promise< SyncResult > =>
			run( siteId, remote.id, ( signal ) =>
				pullSite( execute, sitePath, remote, options, signal )
			),
		preview: async (
			siteId: string,
			sitePath: string,
			hostname?: string,
			name?: string,
			liveSite?: string
		): Promise< SyncResult & { url?: string } > => {
			const id = key( siteId, PREVIEW_SYNC_ID );
			const controller = new AbortController();
			controllers.set( id, controller );
			try {
				const { url } = await previewSite(
					execute,
					sitePath,
					hostname,
					name,
					liveSite,
					controller.signal
				);
				return { cancelled: false, url };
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
		},
		cancel: ( siteId: string, remoteSiteId: string | number ): void => {
			controllers.get( key( siteId, remoteSiteId ) )?.abort();
		},
	};
}
