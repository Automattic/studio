<?php
/**
 * Studio's operations on a site's MySQL database, for the sites that run on the user's own
 * server. The connection comes as JSON in the STUDIO_MYSQL environment variable, so the
 * password doesn't show in the process list.
 *
 * Usage: php mysql.php <command> [arguments]
 *   create               Creates the database if it doesn't exist.
 *   check                Connects to the database.
 *   tables               Prints the database's tables as JSON.
 *   export <file> [table…]  Writes the tables (all by default) to an SQL file.
 *   import <file>        Runs the statements of an SQL file.
 *   reset                Drops every table.
 *   hash                 Prints a hash of every row but the ones WordPress rewrites on its own.
 */

mysqli_report( MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT );

function quote_name( $name ) {
	return '`' . str_replace( '`', '``', $name ) . '`';
}

function list_tables( mysqli $db ) {
	$tables = array();
	$result = $db->query( "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'" );
	while ( $row = $result->fetch_row() ) {
		$tables[] = $row[0];
	}
	return $tables;
}

function export_tables( mysqli $db, $file, array $tables ) {
	$out = fopen( $file, 'wb' );
	fwrite( $out, "SET NAMES utf8mb4;\nSET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO';\nSET FOREIGN_KEY_CHECKS = 0;\n\n" );
	foreach ( $tables as $table ) {
		$create = $db->query( 'SHOW CREATE TABLE ' . quote_name( $table ) )->fetch_row()[1];
		fwrite( $out, 'DROP TABLE IF EXISTS ' . quote_name( $table ) . ";\n$create;\n" );
		$result = $db->query( 'SELECT * FROM ' . quote_name( $table ), MYSQLI_USE_RESULT );
		$insert = '';
		while ( $row = $result->fetch_row() ) {
			$values = array_map(
				function ( $value ) use ( $db ) {
					return null === $value ? 'NULL' : "'" . $db->real_escape_string( $value ) . "'";
				},
				$row
			);
			$insert .= ( '' === $insert ? 'INSERT INTO ' . quote_name( $table ) . ' VALUES ' : ',' )
				. '(' . implode( ',', $values ) . ')';
			if ( strlen( $insert ) > 1000000 ) {
				fwrite( $out, "$insert;\n" );
				$insert = '';
			}
		}
		$result->free();
		fwrite( $out, '' === $insert ? "\n" : "$insert;\n\n" );
	}
	fwrite( $out, "SET FOREIGN_KEY_CHECKS = 1;\n" );
	fclose( $out );
}

function run_statement( mysqli $db, $statement ) {
	try {
		$db->query( $statement );
	} catch ( mysqli_sql_exception $e ) {
		// 1065: a statement of comments alone.
		if ( 1065 !== $e->getCode() ) {
			throw $e;
		}
	}
}

/**
 * Runs the file's statements one at a time, reading it in chunks. A semicolon ends a statement
 * unless it is in a string, a quoted name or a comment.
 */
function import_file( mysqli $db, $file ) {
	$in     = fopen( $file, 'rb' );
	$buffer = '';
	$start  = 0;
	$pos    = 0;
	// The quote or comment the scan is in: ', ", `, "\n" for a line comment, "*/" for a block one.
	$until = null;
	while ( ! feof( $in ) ) {
		$buffer = substr( $buffer, $start ) . fread( $in, 1 << 20 );
		$pos   -= $start;
		$start  = 0;
		$length = strlen( $buffer );
		// Leaves two bytes to look ahead at, unless the file ends here.
		$end = feof( $in ) ? $length : $length - 2;
		while ( $pos < $end ) {
			if ( null === $until ) {
				$pos += strcspn( $buffer, ";'\"`-#/", $pos, $end - $pos );
				if ( $pos >= $end ) {
					break;
				}
				$char = $buffer[ $pos ];
				$next = substr( $buffer, $pos, 3 );
				if ( ';' === $char ) {
					run_statement( $db, substr( $buffer, $start, $pos - $start ) );
					$start = $pos + 1;
				} elseif ( "'" === $char || '"' === $char || '`' === $char ) {
					$until = $char;
				} elseif ( '#' === $char || preg_match( '/^--\s/', $next ) ) {
					$until = "\n";
				} elseif ( '/*' === substr( $next, 0, 2 ) ) {
					$until = '*/';
					++$pos;
				}
				++$pos;
				continue;
			}
			if ( '*/' === $until || "\n" === $until ) {
				$found = strpos( $buffer, $until, $pos );
				if ( false === $found || $found >= $end ) {
					$pos = $end;
					break;
				}
				$pos   = $found + strlen( $until );
				$until = null;
				continue;
			}
			$pos += strcspn( $buffer, $until . '\\', $pos, $end - $pos );
			if ( $pos >= $end ) {
				break;
			}
			if ( '\\' === $buffer[ $pos ] && '`' !== $until ) {
				$pos += 2;
				continue;
			}
			// A doubled quote stands for the quote itself.
			if ( $pos + 1 < $length && $buffer[ $pos + 1 ] === $until ) {
				$pos += 2;
				continue;
			}
			$until = null;
			++$pos;
		}
	}
	fclose( $in );
	if ( '' !== trim( substr( $buffer, $start ) ) ) {
		run_statement( $db, substr( $buffer, $start ) );
	}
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

function hash_rows( mysqli $db ) {
	$hash = hash_init( 'sha256' );
	foreach ( list_tables( $db ) as $table ) {
		hash_update( $hash, "table:$table\n" );
		$keys    = array();
		$columns = $db->query( 'SHOW KEYS FROM ' . quote_name( $table ) . " WHERE Key_name = 'PRIMARY'" );
		while ( $key = $columns->fetch_assoc() ) {
			$keys[] = quote_name( $key['Column_name'] );
		}
		$order  = $keys ? ' ORDER BY ' . implode( ',', $keys ) : '';
		$result = $db->query( 'SELECT * FROM ' . quote_name( $table ) . $order, MYSQLI_USE_RESULT );
		while ( $row = $result->fetch_assoc() ) {
			if ( ! is_volatile_row( $table, $row ) ) {
				hash_update( $hash, json_encode( array_values( $row ), JSON_INVALID_UTF8_SUBSTITUTE ) . "\n" );
			}
		}
		$result->free();
	}
	echo hash_final( $hash );
}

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
	$command = $argv[1] ?? '';
	if ( 'create' === $command ) {
		$db->query( 'CREATE DATABASE IF NOT EXISTS ' . quote_name( $connection['name'] ) );
		exit( 0 );
	}
	$db->select_db( $connection['name'] );
	switch ( $command ) {
		case 'check':
			break;
		case 'tables':
			echo json_encode( list_tables( $db ) );
			break;
		case 'export':
			$tables = array_slice( $argv, 3 );
			export_tables( $db, $argv[2], $tables ? $tables : list_tables( $db ) );
			break;
		case 'import':
			import_file( $db, $argv[2] );
			break;
		case 'reset':
			$db->query( 'SET FOREIGN_KEY_CHECKS = 0' );
			foreach ( list_tables( $db ) as $table ) {
				$db->query( 'DROP TABLE ' . quote_name( $table ) );
			}
			break;
		case 'hash':
			hash_rows( $db );
			break;
		default:
			fwrite( STDERR, "Unknown command: $command\n" );
			exit( 2 );
	}
} catch ( mysqli_sql_exception $e ) {
	fwrite( STDERR, $e->getMessage() );
	exit( 1 );
}
