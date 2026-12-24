<?php
/**
 * Studio's operations on a site's MySQL database, for the sites that run on the user's own
 * server. The connection comes as JSON in the STUDIO_MYSQL environment variable, so the
 * password doesn't show in the process list.
 *
 * Usage: php mysql.php <command> [table…]
 *   create  Creates the database if it doesn't exist.
 *   tables  Prints the names of the database's tables as JSON.
 *   drop    Drops the tables.
 *   hash    Prints a hash of every row of the tables but the ones WordPress rewrites on its own.
 *   run     Runs the PHP in STUDIO_SCRIPT, written for `wp eval`, without WordPress.
 */

mysqli_report( MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT );

class WP_CLI {
	public static function error( $message ) {
		fwrite( STDERR, $message );
		exit( 1 );
	}
}

function quote_name( $name ) {
	return '`' . str_replace( '`', '``', $name ) . '`';
}

function open_database( mysqli $db, $name, $create = false ) {
	try {
		$db->select_db( $name );
	} catch ( mysqli_sql_exception $e ) {
		// 1049: the database doesn't exist.
		if ( ! $create || 1049 !== $e->getCode() ) {
			throw $e;
		}
		// The collation WordPress picks for its own tables. MySQL 8's default is one that MariaDB,
		// which many hosts run, doesn't have.
		$db->query( 'CREATE DATABASE ' . quote_name( $name ) . ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_520_ci' );
		$db->select_db( $name );
	}
}

function list_tables( mysqli $db ) {
	$result = $db->query( "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'" );
	return array_column( $result->fetch_all( MYSQLI_NUM ), 0 );
}

/**
 * The rows WordPress writes while the site is visited, as `isVolatileRow` in
 * apps/cli/lib/site-versions.ts describes them.
 */
function is_volatile_row( $table, array $row ) {
	if ( preg_match( '/options$/', $table ) ) {
		return (bool) preg_match( '/^(_site)?_transient_|^cron$/', $row['option_name'] ?? '' );
	}
	if ( preg_match( '/usermeta$/', $table ) ) {
		return (bool) preg_match(
			'/^(session_tokens|\w*user-settings(-time)?|\w*dashboard_quick_press_last_post_id)$/',
			$row['meta_key'] ?? ''
		);
	}
	if ( preg_match( '/postmeta$/', $table ) ) {
		return '_edit_lock' === ( $row['meta_key'] ?? '' );
	}
	if ( preg_match( '/posts$/', $table ) ) {
		return 'auto-draft' === ( $row['post_status'] ?? '' );
	}
	return false;
}

function hash_rows( mysqli $db, array $tables ) {
	$hash = hash_init( 'sha256' );
	foreach ( $tables as $table ) {
		hash_update( $hash, "table:$table\n" );
		$keys   = $db->query( 'SHOW KEYS FROM ' . quote_name( $table ) . " WHERE Key_name = 'PRIMARY'" );
		$keys   = array_map( 'quote_name', array_column( $keys->fetch_all( MYSQLI_ASSOC ), 'Column_name' ) );
		$order  = $keys ? ' ORDER BY ' . implode( ',', $keys ) : '';
		$result = $db->query( 'SELECT * FROM ' . quote_name( $table ) . $order, MYSQLI_USE_RESULT );
		while ( $row = $result->fetch_assoc() ) {
			if ( ! is_volatile_row( $table, $row ) ) {
				hash_update( $hash, serialize( array_values( $row ) ) );
			}
		}
		$result->free();
	}
	echo hash_final( $hash );
}

$command = $argv[1] ?? '';
$tables  = array_slice( $argv, 2 );

try {
	$connection = json_decode( getenv( 'STUDIO_MYSQL' ), true );
	$db         = new mysqli(
		$connection['host'],
		$connection['user'],
		$connection['password'],
		'',
		$connection['port'] ?? 3306,
		$connection['socket'] ?? null
	);
	$db->set_charset( 'utf8mb4' );
	// WordPress's tables default dates to zero, which the strict modes reject. WordPress leaves
	// them out of its own sessions too.
	$db->query( "SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'" );
	open_database( $db, $connection['name'], 'create' === $command );
	switch ( $command ) {
		case 'create':
			break;
		case 'tables':
			echo json_encode( list_tables( $db ) );
			break;
		case 'drop':
			$db->query( 'SET FOREIGN_KEY_CHECKS = 0' );
			foreach ( $tables as $table ) {
				$db->query( 'DROP TABLE ' . quote_name( $table ) );
			}
			break;
		case 'hash':
			hash_rows( $db, $tables );
			break;
		case 'run':
			// As in WordPress, whose queries report errors by returning false.
			mysqli_report( MYSQLI_REPORT_OFF );
			$wpdb = (object) array( 'dbh' => $db );
			eval( getenv( 'STUDIO_SCRIPT' ) );
			break;
		default:
			WP_CLI::error( "Unknown command: $command" );
	}
} catch ( mysqli_sql_exception $e ) {
	WP_CLI::error( $e->getMessage() );
}
