import { SQL_STATEMENTS } from '../mysql-backup';
import { STAGING } from './staged-database';

// Rewrite the table operand of dump statements, not lines that may belong to an INSERT value.
// The input can be compressed even if gzip is no longer installed on the server.
export const STAGE_BACKUP_SQL = `ini_set( 'display_errors', 'stderr' );
${ SQL_STATEMENTS }
$in = gzopen( getenv( 'STUDIO_DUMP' ), 'rb' );
$out = fopen( getenv( 'STUDIO_STAGED_SQL' ), 'wb' );
if ( ! $in || ! $out ) {
	WP_CLI::error( 'Could not open the database backup for staging.' );
}
$prefix = getenv( 'STUDIO_PREFIX' );
$tables = array();
foreach ( $statements( $in ) as $sql ) {
	$sql = trim( $sql );
	// Preserve executable SET comments, but strip ordinary leading block comments.
	$sql = preg_replace( '~^(?:/\\*(?![!M]).*?\\*/\\s*)+~s', '', $sql );
	if ( '' === $sql ) {
		continue;
	}
	if ( preg_match( '~^(?:/\\*(?:M)?![0-9]+\\s*)?(DROP TABLE IF EXISTS|CREATE TABLE(?: IF NOT EXISTS)?|INSERT INTO|ALTER TABLE|LOCK TABLES)\\s+\`([a-z0-9_]+)\`~i', $sql, $match, PREG_OFFSET_CAPTURE ) ) {
		list( $name, $offset ) = $match[2];
		if ( 0 !== strpos( $name, $prefix ) || $name === $prefix ) {
			WP_CLI::error( 'The backup contains a table outside the site’s database prefix.' );
		}
		if ( 0 === stripos( $match[1][0], 'CREATE TABLE' ) ) {
			$tables[$name] = true;
		}
		$sql = substr_replace( $sql, '${ STAGING }' . substr( $name, strlen( $prefix ) ), $offset, strlen( $name ) );
	} elseif ( ! preg_match( '~^(?:(?:/\\*(?:M)?![0-9]+\\s*)?SET\\s|UNLOCK TABLES$|COMMIT$)~i', $sql ) ) {
		WP_CLI::error( 'The backup contains an unsupported SQL statement.' );
	}
	$sql .= ";\\n";
	if ( strlen( $sql ) !== fwrite( $out, $sql ) ) {
		WP_CLI::error( 'Could not write the staged database backup.' );
	}
}
if ( ! $tables || ! fclose( $out ) ) {
	WP_CLI::error( 'Could not stage the database backup.' );
}
echo 'studio-tables:', implode( ',', array_keys( $tables ) ), "\\n";`;
