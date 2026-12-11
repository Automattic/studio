import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * A local Studio site read from its files and its SQLite database
 * (wp-content/database/.ht.sqlite), read-only and without starting it.
 */
export interface WordPressSite {
	root: string;
	// The table prefix wp-config.php sets; imported sites can use one other than wp_.
	prefix: string;
	// An option's stored value as text, or undefined when it is not set.
	option( name: string ): string | undefined;
	// Rows of a query on the site's tables; none when the query fails or the database can't be read.
	query< Row >( sql: string, ...params: Array< string | number > ): Row[];
}

interface Database {
	prepare( sql: string ): { all( ...params: Array< string | number > ): unknown[] };
	close(): void;
}

function tablePrefix( root: string ): string {
	try {
		const config = readFileSync( path.join( root, 'wp-config.php' ), 'utf8' );
		return /\$table_prefix\s*=\s*['"](\w+)['"]/.exec( config )?.[ 1 ] ?? 'wp_';
	} catch {
		return 'wp_';
	}
}

async function openDatabase( root: string ): Promise< Database | undefined > {
	const file = path.join( root, 'wp-content', 'database', '.ht.sqlite' );
	if ( ! existsSync( file ) ) {
		return undefined;
	}
	try {
		const { DatabaseSync } = await import( 'node:sqlite' );
		// Waits out a running site's write rather than failing.
		return new DatabaseSync( file, { readOnly: true, timeout: 5000 } );
	} catch {
		return undefined;
	}
}

/** Runs `read` on the site at `root`, then closes its database. */
export async function readWordPressSite< T >(
	root: string,
	read: ( site: WordPressSite ) => T | Promise< T >
): Promise< T > {
	const db = await openDatabase( root );
	const prefix = tablePrefix( root );
	const query = < Row >( sql: string, ...params: Array< string | number > ): Row[] => {
		try {
			return ( db?.prepare( sql ).all( ...params ) ?? [] ) as Row[];
		} catch {
			return [];
		}
	};
	const site: WordPressSite = {
		root,
		prefix,
		query,
		option( name ) {
			const [ row ] = query< { value: string } >(
				`SELECT option_value AS value FROM ${ prefix }options WHERE option_name = ?`,
				name
			);
			return row?.value;
		},
	};
	try {
		return await read( site );
	} finally {
		db?.close();
	}
}
