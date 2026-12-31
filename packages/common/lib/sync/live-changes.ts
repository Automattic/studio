import { __, _n, sprintf } from '@wordpress/i18n';
import type { LiveChanges } from '@studio/providers';

// Kept free of Node imports: the Studio app reads the refusal code from here too.

// The code of a push refused because the live site changed since the last sync.
export const LIVE_CHANGED_CODE = 'live_changed';

/**
 * When, as far as Studio knows, the live database last matched the local one: the connection's
 * last pull or push that included the database. A connection saved before those were recorded
 * falls back to its last pull or push of any kind. Undefined when no sync included the database.
 */
export function getLastSyncTime(
	connection:
		| {
				lastPullTimestamp?: string | null;
				lastPushTimestamp?: string | null;
				lastDatabaseSyncTimestamp?: string | null;
		  }
		| undefined
): string | undefined {
	if ( connection?.lastDatabaseSyncTimestamp !== undefined ) {
		return connection.lastDatabaseSyncTimestamp ?? undefined;
	}
	return [ connection?.lastPullTimestamp, connection?.lastPushTimestamp ]
		.filter( ( time ): time is string => !! time )
		.sort()
		.at( -1 );
}

function hasLiveChanges( { posts, comments, siteDesign, orders = 0 }: LiveChanges ): boolean {
	return posts > 0 || comments > 0 || siteDesign > 0 || orders > 0;
}

function joinParts( parts: string[] ): string {
	switch ( parts.length ) {
		case 1:
			return parts[ 0 ];
		case 2:
			return sprintf(
				/* translators: 1: and 2: counts, such as "2 content changes" and "1 new comment" */
				__( '%1$s and %2$s' ),
				...( parts as [ string, string ] )
			);
		case 3:
			return sprintf(
				/* translators: 1:, 2: and 3: counts, such as "2 content changes", "3 design changes" and "1 new comment" */
				__( '%1$s, %2$s and %3$s' ),
				...( parts as [ string, string, string ] )
			);
		default:
			return sprintf(
				/* translators: 1: to 4: counts, such as "1 new or updated order", "2 content changes", "3 design changes" and "1 new comment" */
				__( '%1$s, %2$s, %3$s and %4$s' ),
				...( parts as [ string, string, string, string ] )
			);
	}
}

// Posts, pages and media count as content; templates, template parts, menus, synced patterns and
// global styles as design.
function describeChanges( { posts, comments, siteDesign, orders = 0 }: LiveChanges ): string {
	return joinParts(
		[
			orders
				? sprintf( _n( '%d new or updated order', '%d new or updated orders', orders ), orders )
				: '',
			posts ? sprintf( _n( '%d content change', '%d content changes', posts ), posts ) : '',
			siteDesign
				? sprintf( _n( '%d design change', '%d design changes', siteDesign ), siteDesign )
				: '',
			comments ? sprintf( _n( '%d new comment', '%d new comments', comments ), comments ) : '',
		].filter( Boolean )
	);
}

function getLiveChangesMessage( siteName: string, changes: LiveChanges ): string {
	return sprintf(
		/* translators: 1: site name, 2: what changed, such as "2 content changes and 5 new comments" */
		__(
			'Since your last sync, %1$s has %2$s. Publishing the database replaces the live one, so those changes would be lost.'
		),
		siteName,
		describeChanges( changes )
	);
}

// For a push that stopped because the live site changed after the check before it.
export function getChangedDuringPushMessage( siteName: string, changes: LiveChanges ): string {
	return sprintf(
		/* translators: 1: site name, 2: what changed, such as "2 content changes and 5 new comments" */
		__(
			'While the push ran, %1$s got %2$s. The push stopped before it replaced the live database, which would have lost those changes.'
		),
		siteName,
		describeChanges( changes )
	);
}

type SyncedConnection =
	| ( NonNullable< Parameters< typeof getLastSyncTime >[ 0 ] > & { databaseRestored?: boolean } )
	| undefined;

/** What the live-changes check found before a push that replaces the live database. */
export type LiveChangesCheck =
	// No sync of this connection included the database, so there is nothing to compare with.
	| { kind: 'skipped' }
	| { kind: 'unchanged' }
	// Something changed live: refuse the push, or ask, with `message`.
	| { kind: 'changed'; message: string }
	// The check itself failed, so changes may be there: refuse the push, or ask, all the same.
	| { kind: 'failed'; message: string };

/**
 * Asks the live site what changed since the connection's last database sync. Every Studio app
 * runs this before a push that includes the database, and decides what to do with the result.
 */
export async function checkLiveChanges( {
	connection,
	siteName,
	fetchChanges,
}: {
	connection: SyncedConnection;
	siteName: string;
	fetchChanges: ( since: string ) => Promise< LiveChanges >;
} ): Promise< LiveChangesCheck > {
	if ( connection?.databaseRestored ) {
		return {
			kind: 'changed',
			message: sprintf(
				/* translators: %s: site name */
				__(
					'The database of %s was restored from a server checkpoint since your last sync. Publishing the database replaces it, so what the restore brought back would be lost.'
				),
				siteName
			),
		};
	}
	const since = getLastSyncTime( connection );
	if ( ! since ) {
		return { kind: 'skipped' };
	}
	let changes: LiveChanges;
	try {
		changes = await fetchChanges( since );
	} catch ( error ) {
		return {
			kind: 'failed',
			message: sprintf(
				/* translators: 1: site name, 2: error message */
				__(
					'Could not check %1$s for changes made since your last sync (%2$s). Publishing the database replaces the live one, so any such changes would be lost.'
				),
				siteName,
				error instanceof Error ? error.message : String( error )
			),
		};
	}
	return hasLiveChanges( changes )
		? { kind: 'changed', message: getLiveChangesMessage( siteName, changes ) }
		: { kind: 'unchanged' };
}
