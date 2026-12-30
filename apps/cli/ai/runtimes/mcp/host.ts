import {
	CliCommandError,
	cliProgressMessageSchema,
	cliResultMessageSchema,
	createCliRunner,
	type CliRunner,
} from '@studio/common/lib/cli-process';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import { syncedSiteSchema, type SyncedSite } from '@studio/common/lib/sync/synced-site';
import { runSyncCommand } from '@studio/common/sites/sync';
import { resolveCompleter, resolveDesignModels } from 'cli/ai/auth';
import { cliAgentHost } from 'cli/ai/host';
import { pullSelectionFromSyncOptions } from 'cli/lib/pull/pull-selection';
import { parseSyncOptions } from 'cli/lib/sync-api';
import type { StudioAgentHost } from '@studio/agent/node';

let runner: CliRunner | undefined;

// Runs `studio push` or `studio pull` in a process of its own, as the Studio apps do: a sync
// cancels by exiting its process, which must not be the one serving the client.
async function runSync(
	args: string[],
	onProgress: ( message: string ) => void,
	signal: AbortSignal | undefined
): Promise< SyncedSite | undefined > {
	runner ??= createCliRunner( { cliBinary: process.argv[ 1 ] } );
	let reported: unknown;
	try {
		await runSyncCommand( runner.executeCliCommand, args, signal, ( message ) => {
			const result = cliResultMessageSchema.safeParse( message );
			if ( result.success ) {
				reported = result.data.value;
				return;
			}
			const progress = cliProgressMessageSchema.safeParse( message );
			if ( progress.success ) {
				onProgress( progress.data.message );
			}
		} );
	} catch ( error ) {
		throw error instanceof CliCommandError && error.lastErrorMessage
			? new Error( error.lastErrorMessage )
			: error;
	}
	// A sync the user backed out of reports no site.
	return syncedSiteSchema.optional().catch( undefined ).parse( reported );
}

const syncArgs = (
	command: 'push' | 'pull',
	sitePath: string,
	options: string,
	remoteSite: string | undefined
) => [
	command,
	'--path',
	sitePath,
	...( remoteSite ? [ '--remote-site', remoteSite ] : [] ),
	'--options',
	options,
];

// The Reprint pull takes its selection as flags of its own.
function reprintSelectionArgs( options: string ): string[] {
	const { only, skipDatabase, skipFiles } = pullSelectionFromSyncOptions(
		parseSyncOptions( options )
	);
	return [
		...( only ?? [] ).flatMap( ( onlyPath ) => [ '--only', onlyPath ] ),
		...( skipDatabase ? [ '--skip-database' ] : [] ),
		...( skipFiles ? [ '--skip-files' ] : [] ),
	];
}

// Asks the syncs still running to stop, when the server shuts down.
export function stopSyncs() {
	runner?.killAll( { force: false } );
}

// The CLI's host for `studio mcp`, a process that outlives its tool calls.
export const mcpAgentHost: StudioAgentHost = {
	...cliAgentHost,
	completer: ( picked ) => resolveCompleter( undefined, picked ),
	designModels: () => resolveDesignModels(),
	agentDesigns: true,
	sync: {
		connectedSites: ( site ) => cliAgentHost.sync.connectedSites( site ),
		push: ( site, options, remoteSite, onProgress, signal, flags ) =>
			runSync(
				[
					...syncArgs( 'push', site.path, options, remoteSite ),
					...( flags?.overwriteLiveChanges ? [ '--overwrite-live-changes' ] : [] ),
				],
				onProgress,
				signal
			),
		pull: ( site, options, remoteSite, onProgress, signal ) =>
			runSync(
				[
					...syncArgs( 'pull', site.path, options, remoteSite ),
					...( usesReprintPull( remoteSite ) ? reprintSelectionArgs( options ) : [] ),
				],
				onProgress,
				signal
			),
	},
};
