// Writes the tables in STUDIO_TABLES (comma-separated) to STUDIO_FILE as SQL, as mysqldump would.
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
$write( "/*!40101 SET NAMES utf8mb4 */;\\n/*!40014 SET FOREIGN_KEY_CHECKS=0 */;\\n" );
foreach ( array_filter( explode( ',', getenv( 'STUDIO_TABLES' ) ) ) as $table ) {
	$table = str_replace( '\`', '\`\`', $table );
	$create = mysqli_query( $db, "SHOW CREATE TABLE \`$table\`" );
	$rows = $create ? mysqli_query( $db, "SELECT * FROM \`$table\`", MYSQLI_USE_RESULT ) : false;
	if ( ! $rows ) {
		WP_CLI::error( mysqli_error( $db ) );
	}
	$write( "\\nDROP TABLE IF EXISTS \`$table\`;\\n" . mysqli_fetch_row( $create )[1] . ";\\n" );
	// Binary strings go as hex, which no character set can change on the way.
	$binary = array();
	foreach ( mysqli_fetch_fields( $rows ) as $field ) {
		$binary[] = 63 === $field->charsetnr && $field->type >= 249 && $field->type <= 254;
	}
	$values = '';
	while ( $row = mysqli_fetch_row( $rows ) ) {
		foreach ( $row as $i => $value ) {
			if ( null === $value ) {
				$row[ $i ] = 'NULL';
			} elseif ( $binary[ $i ] && '' !== $value ) {
				$row[ $i ] = '0x' . bin2hex( $value );
			} else {
				$row[ $i ] = "'" . mysqli_real_escape_string( $db, $value ) . "'";
			}
		}
		$values .= ( '' === $values ? '' : ',' ) . '(' . implode( ',', $row ) . ')';
		if ( strlen( $values ) > 1048576 ) {
			$write( "INSERT INTO \`$table\` VALUES $values;\\n" );
			$values = '';
		}
	}
	if ( '' !== $values ) {
		$write( "INSERT INTO \`$table\` VALUES $values;\\n" );
	}
	mysqli_free_result( $rows );
}
$write( "/*!40014 SET FOREIGN_KEY_CHECKS=1 */;\\n" );
if ( ! fflush( $out ) || ! fclose( $out ) ) {
	WP_CLI::error( 'Could not finish writing the database backup.' );
}`;
