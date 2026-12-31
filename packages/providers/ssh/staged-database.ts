export const STAGING = 'studio_new_';

// Drops staging tables a push that failed left behind.
export const DROP_STAGING = `global $wpdb;
foreach ( $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( '${ STAGING }' ) . '%' ) ) as $table ) {
	$wpdb->query( "DROP TABLE \`$table\`" );
}`;

// Swaps the staging tables in, in one RENAME TABLE, and drops the tables they replaced.
export const SWAP_TABLES = `global $wpdb;
$staging = '${ STAGING }';
$replaced = 'studio_old_';
$renames = array();
$old = array();
foreach ( $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $staging ) . '%' ) ) as $table ) {
	$name = substr( $table, strlen( $staging ) );
	$live = $wpdb->prefix . $name;
	if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $live ) ) ) ) {
		$renames[] = "\`$live\` TO \`$replaced$name\`";
		$old[] = "\`$replaced$name\`";
	}
	$renames[] = "\`$table\` TO \`$live\`";
}
// An undo can also cover a table that was absent immediately before the restore.
foreach ( explode( ',', getenv( 'STUDIO_REMOVE_TABLES' ) ?: '' ) as $live ) {
	if ( $live && $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $live ) ) ) ) {
		$name = substr( $live, strlen( $wpdb->prefix ) );
		$renames[] = "\`$live\` TO \`$replaced$name\`";
		$old[] = "\`$replaced$name\`";
	}
}
if ( $old ) {
	$wpdb->query( 'DROP TABLE IF EXISTS ' . implode( ', ', $old ) );
}
if ( $renames && false === $wpdb->query( 'RENAME TABLE ' . implode( ', ', $renames ) ) ) {
	WP_CLI::error( $wpdb->last_error );
}
if ( $old ) {
	$wpdb->query( 'DROP TABLE ' . implode( ', ', $old ) );
}`;

// Both callers pass only the live tables about to be replaced.
export const BACKUP_DATABASE = `studio_backup_database() {
	[ -n "$2" ] || return 0
	studio_export "$1/backup.sql" "$2"
	[ -s "$1/backup.sql" ]
	if studio_has gzip; then gzip "$1/backup.sql"; fi
}`;
