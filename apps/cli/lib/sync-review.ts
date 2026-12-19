import { getProviderSites, type RemoteSite, type SitesProviderId } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { confirm } from 'cli/lib/prompts';
import type { SyncOption } from '@studio/common/types/sync';

export interface SyncTransfer {
	direction: 'push' | 'pull';
	provider: SitesProviderId;
	localSiteName: string;
	remoteSite: RemoteSite;
	// What the transfer replaces, from `describeSyncOptions` or `describePullSelection`.
	items: string;
}

/**
 * Shown before a push or pull overwrites a site: false stops it. `picked` says the user just chose
 * the remote site in a picker. Commands run without one when an app or the agent asked the user.
 */
export type ReviewTransfer = (
	summary: string,
	options: { picked: boolean }
) => Promise< boolean >;

export function describeTransfer( {
	direction,
	provider,
	localSiteName,
	remoteSite,
	items,
}: SyncTransfer ) {
	const target = `${ remoteSite.name } (${ remoteSite.url })`;
	const details = getProviderSites( provider )
		.describe( remoteSite as never )
		.details.map( ( { title, value } ) => `${ title }: ${ value }` );
	return [
		direction === 'push'
			? sprintf( __( 'Push "%1$s" to %2$s' ), localSiteName, target )
			: sprintf( __( 'Pull %1$s into "%2$s"' ), target, localSiteName ),
		...details,
		direction === 'push'
			? sprintf( __( 'Replaces on the remote site: %s' ), items )
			: sprintf( __( 'Replaces in the local site: %s' ), items ),
	].join( '\n' );
}

export function describeSyncOptions( options: SyncOption[], paths?: string[] ): string {
	if ( paths?.length ) {
		return [ ...paths, ...( options.includes( 'sqls' ) ? [ __( 'database' ) ] : [] ) ].join( ', ' );
	}
	if ( options.includes( 'all' ) ) {
		return __( 'files and database' );
	}
	const labels: Partial< Record< SyncOption, string > > = {
		plugins: __( 'plugins' ),
		themes: __( 'themes' ),
		uploads: __( 'uploads' ),
		contents: __( 'wp-content files' ),
		sqls: __( 'database' ),
	};
	return options.flatMap( ( option ) => labels[ option ] ?? [] ).join( ', ' );
}

export function describePullSelection( selection: {
	skipDatabase?: boolean;
	skipFiles?: boolean;
	databaseOnly?: boolean;
	only?: string[];
	fileOnlyPaths?: string[];
} ): string {
	const paths = selection.fileOnlyPaths ?? selection.only ?? [];
	const files =
		selection.skipFiles || selection.databaseOnly
			? []
			: paths.length
			? paths
			: [ selection.skipDatabase ? __( 'files' ) : __( 'files and database' ) ];
	const database =
		selection.skipDatabase || ( ! paths.length && files.length ) ? [] : [ __( 'database' ) ];
	return [ ...files, ...database ].join( ', ' );
}

/** The review `studio push` and `studio pull` run: a terminal asks, unless the user just picked the site. */
export const reviewInTerminal: ReviewTransfer = async ( summary, { picked } ) => {
	if ( ! process.stdin.isTTY || picked ) {
		console.log( `${ summary }\n` );
		return true;
	}
	try {
		return await confirm( { message: `${ summary }\n${ __( 'Continue?' ) }`, default: false } );
	} catch ( error ) {
		if ( error instanceof Error && error.name === 'ExitPromptError' ) {
			return false;
		}
		throw error;
	}
};
