// Writes the tables in STUDIO_TABLES (comma-separated) to STUDIO_FILE as SQL, as mysqldump would.
// STUDIO_PORTABLE replaces the collations only MySQL 8 or only MariaDB has, for a dump that goes to
// another server.
export const EXPORT_SQL = `ini_set( 'display_errors', 'stderr' );
global $wpdb;
$db = $wpdb->dbh;
$out = fopen( getenv( 'STUDIO_FILE' ), 'wb' );
if ( ! $db instanceof mysqli || ! $out ) {
	WP_CLI::error( 'Studio can’t export this database without mysqldump.' );
}
$write = function ( $text ) use ( $out ) {
	if ( strlen( $text ) !== fwrite( $out, $text ) ) {
		WP_CLI::error( 'Could not write the database backup.' );
	}
};
// Match mysqldump's UTC handling on both sides of a TIMESTAMP round trip.
$utc = "SET @OLD_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00'";
$restore = 'SET TIME_ZONE=COALESCE(@OLD_TIME_ZONE, @@TIME_ZONE)';
if ( ! mysqli_query( $db, $utc ) ) {
	WP_CLI::error( mysqli_error( $db ) );
}
$write( "/*!40101 SET NAMES utf8mb4 */;\\n/*!40014 SET FOREIGN_KEY_CHECKS=0 */;\\n$utc;\\n" );
foreach ( array_filter( explode( ',', getenv( 'STUDIO_TABLES' ) ) ) as $table ) {
	$table = str_replace( '\`', '\`\`', $table );
	$create = mysqli_query( $db, "SHOW CREATE TABLE \`$table\`" );
	$fields = $create ? mysqli_query( $db, "SHOW COLUMNS FROM \`$table\`" ) : false;
	$columns = array();
	while ( $fields && $field = mysqli_fetch_assoc( $fields ) ) {
		// The server computes generated columns and refuses values for them.
		if ( ! preg_match( '/VIRTUAL|STORED|PERSISTENT/i', $field['Extra'] ) ) {
			$columns[] = '\`' . str_replace( '\`', '\`\`', $field['Field'] ) . '\`';
		}
	}
	$columns = implode( ',', $columns );
	$rows = $columns ? mysqli_query( $db, "SELECT $columns FROM \`$table\`", MYSQLI_USE_RESULT ) : false;
	if ( ! $rows ) {
		WP_CLI::error( mysqli_error( $db ) );
	}
	$create = mysqli_fetch_row( $create )[1];
	if ( getenv( 'STUDIO_PORTABLE' ) ) {
		$create = preg_replace(
			array( '/\\b(utf8mb\\d)_0900_bin\\b/', '/\\b(utf8mb\\d)_\\w*(?:0900|uca1400)\\w*/' ),
			array( '$1_bin', '$1_unicode_ci' ),
			$create
		);
	}
	$write( "\\nDROP TABLE IF EXISTS \`$table\`;\\n$create;\\n" );
	// Binary strings go as hex, which no character set can change on the way.
	$binary = array();
	$bit = array();
	foreach ( mysqli_fetch_fields( $rows ) as $field ) {
		$binary[] = 63 === $field->charsetnr && $field->type >= 249 && $field->type <= 254;
		$bit[] = MYSQLI_TYPE_BIT === $field->type;
	}
	$values = '';
	while ( $row = mysqli_fetch_row( $rows ) ) {
		foreach ( $row as $i => $value ) {
			if ( null === $value ) {
				$row[ $i ] = 'NULL';
			} elseif ( $binary[ $i ] && '' !== $value ) {
				$row[ $i ] = '0x' . bin2hex( $value );
			} elseif ( ! $bit[ $i ] ) {
				// A BIT value comes as a number, which quotes would turn into its characters.
				$row[ $i ] = "'" . mysqli_real_escape_string( $db, $value ) . "'";
			}
		}
		$values .= ( '' === $values ? '' : ',' ) . '(' . implode( ',', $row ) . ')';
		if ( strlen( $values ) > 1048576 ) {
			$write( "INSERT INTO \`$table\` ($columns) VALUES $values;\\n" );
			$values = '';
		}
	}
	// The rows are read as they arrive, so a failure partway looks like the last row.
	if ( mysqli_errno( $db ) ) {
		WP_CLI::error( mysqli_error( $db ) );
	}
	if ( '' !== $values ) {
		$write( "INSERT INTO \`$table\` ($columns) VALUES $values;\\n" );
	}
	mysqli_free_result( $rows );
}
if ( ! mysqli_query( $db, $restore ) ) {
	WP_CLI::error( mysqli_error( $db ) );
}
$write( "$restore;\\n/*!40014 SET FOREIGN_KEY_CHECKS=1 */;\\n" );
if ( ! fflush( $out ) || ! fclose( $out ) ) {
	WP_CLI::error( 'Could not finish writing the database backup.' );
}`;

// Runs SQL from STUDIO_FILE or stdin, one statement at a time, and stops at the first failure. A semicolon
// ends a statement only outside quotes, since content often has one inside.
export const IMPORT_SQL = `ini_set( 'display_errors', 'stderr' );
global $wpdb;
$db = $wpdb->dbh;
if ( ! $db instanceof mysqli ) {
	WP_CLI::error( 'Studio can’t import into this database without the mysql client.' );
}
$run = function ( $sql ) use ( $db ) {
	// 1065: a statement of comments alone, such as one for a newer server.
	if ( '' !== trim( $sql ) && ! mysqli_query( $db, $sql ) && 1065 !== mysqli_errno( $db ) ) {
		WP_CLI::error( mysqli_error( $db ) );
	}
};
$run( 'SET FOREIGN_KEY_CHECKS=0' );
$in = fopen( getenv( 'STUDIO_FILE' ) ?: 'php://stdin', 'rb' );
if ( ! $in ) {
	WP_CLI::error( 'Could not open the database backup.' );
}
$statement = '';
$quote = '';
while ( false !== ( $line = fgets( $in ) ) ) {
	if ( '' === $quote && '' === trim( $statement ) && preg_match( '/^\\s*(--|#|$)/', $line ) ) {
		continue;
	}
	$length = strlen( $line );
	$start = 0;
	for ( $i = 0; $i < $length; $i++ ) {
		$i += strcspn( $line, '' === $quote ? "'\\"\`;" : $quote . '\\\\', $i );
		if ( $i >= $length ) {
			break;
		}
		$char = $line[ $i ];
		if ( '\\\\' === $char ) {
			$i++;
		} elseif ( '' !== $quote ) {
			$quote = $char === $quote ? '' : $quote;
		} elseif ( ';' === $char ) {
			$run( $statement . substr( $line, $start, $i - $start ) );
			$statement = '';
			$start = $i + 1;
		} else {
			$quote = $char;
		}
	}
	$statement .= substr( $line, $start );
}
$run( $statement );
$run( 'SET FOREIGN_KEY_CHECKS=1' );`;
