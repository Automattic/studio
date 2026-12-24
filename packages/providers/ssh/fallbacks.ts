import { EXPORT_SQL, IMPORT_SQL } from '../mysql-backup';
import { shellQuote } from './shell';

/*
 * What a server needs beyond PHP, done in PHP through WP-CLI (`wp eval`) when the server lacks the tool:
 * the MySQL client goes through WordPress's own database connection, and tar and gzip through PHP's
 * streams. Warnings go to stderr, so they can't end up in what a script writes to stdout.
 */

// Unpacks the .tar.gz STUDIO_ARCHIVE into the folder STUDIO_TO: its folders and files, with the long
// names of PAX and GNU headers.
const EXTRACT_TAR = `ini_set( 'display_errors', 'stderr' );
$in = gzopen( getenv( 'STUDIO_ARCHIVE' ), 'rb' );
$to = getenv( 'STUDIO_TO' );
$read = function ( $length ) use ( $in ) {
	$data = '';
	while ( strlen( $data ) < $length && ! gzeof( $in ) ) {
		$data .= gzread( $in, min( 1048576, $length - strlen( $data ) ) );
	}
	return $data;
};
$long = '';
while ( 512 === strlen( $header = $read( 512 ) ) && '' !== trim( $header, "\\0" ) ) {
	$name = rtrim( substr( $header, 0, 100 ), "\\0" );
	$prefix = rtrim( substr( $header, 345, 155 ), "\\0" );
	if ( 'ustar' === substr( $header, 257, 5 ) && '' !== $prefix ) {
		$name = "$prefix/$name";
	}
	$size = octdec( trim( substr( $header, 124, 12 ), "\\0 " ) );
	$padded = (int) ceil( $size / 512 ) * 512;
	$type = $header[156];
	if ( 'x' === $type || 'L' === $type ) {
		$data = substr( $read( $padded ), 0, $size );
		if ( 'L' === $type ) {
			$long = rtrim( $data, "\\0" );
		} elseif ( preg_match( '/(?:^|\\n)\\d+ path=([^\\n]*)/', $data, $match ) ) {
			$long = $match[1];
		}
		continue;
	}
	if ( '' !== $long ) {
		$name = $long;
		$long = '';
	}
	$name = preg_replace( '#^(\\./)+#', '', $name );
	if ( '/' === substr( $name, 0, 1 ) || preg_match( '#(^|/)\\.\\.(/|$)#', $name ) ) {
		WP_CLI::error( "The archive has an unsafe path: $name" );
	}
	$path = "$to/$name";
	if ( '5' === $type ) {
		is_dir( $path ) || mkdir( $path, 0755, true );
	} elseif ( '0' === $type || "\\0" === $type ) {
		is_dir( dirname( $path ) ) || mkdir( dirname( $path ), 0755, true );
		$out = fopen( $path, 'wb' );
		for ( $left = $size; $left > 0; $left -= strlen( $chunk ) ) {
			$chunk = $read( min( 1048576, $left ) );
			if ( '' === $chunk ) {
				WP_CLI::error( 'The archive ends early.' );
			}
			fwrite( $out, $chunk );
		}
		fclose( $out );
		$padded -= $size;
	}
	$read( '5' === $type ? 0 : $padded );
}`;

/**
 * Writes a tar of the paths on stdin, one per line, to file descriptor 3, leaving out what matches the
 * patterns in STUDIO_EXCLUDE, one per line, as tar's --exclude does. Symbolic links stay links.
 */
export const CREATE_TAR = `ini_set( 'display_errors', 'stderr' );
$out = fopen( 'php://fd/3', 'wb' );
$excluded = array_filter( explode( "\\n", getenv( 'STUDIO_EXCLUDE' ) ) );
$pad = function ( $size ) use ( $out ) {
	if ( $size % 512 ) {
		fwrite( $out, str_repeat( "\\0", 512 - $size % 512 ) );
	}
};
$header = function ( $name, $type, $size = 0, $link = '', $mode = 0644, $mtime = 0 ) use ( $out ) {
	$block = pack(
		'a100a8a8a8a12a12a8a1a100a6a2a32a32a8a8a155a12',
		substr( $name, 0, 100 ), sprintf( '%07o', $mode ), '0000000', '0000000', sprintf( '%011o', $size ),
		sprintf( '%011o', $mtime ), str_repeat( ' ', 8 ), $type, substr( $link, 0, 100 ), 'ustar', '00',
		'', '', '', '', '', ''
	);
	$sum = array_sum( array_map( 'ord', str_split( $block ) ) );
	fwrite( $out, substr_replace( $block, sprintf( '%06o', $sum ) . "\\0 ", 148, 8 ) );
};
// A name or link longer than a header holds goes in a PAX header before it.
$entry = function ( $name, $type, $size = 0, $link = '', $mode = 0644, $mtime = 0 ) use ( $out, $header, $pad ) {
	if ( strlen( $name ) > 100 || strlen( $link ) > 100 ) {
		$pax = '';
		foreach ( array( 'path' => $name, 'linkpath' => $link ) as $key => $value ) {
			if ( '' === $value ) {
				continue;
			}
			$record = " $key=$value\\n";
			$length = strlen( $record ) + 1;
			while ( strlen( $length . $record ) !== $length ) {
				$length = strlen( $length . $record );
			}
			$pax .= $length . $record;
		}
		$header( 'PaxHeader', 'x', strlen( $pax ) );
		fwrite( $out, $pax );
		$pad( strlen( $pax ) );
	}
	$header( $name, $type, $size, $link, $mode, $mtime );
};
// An item that ends in \`/.\` is the folder a link points to, sent under the link's name.
$add = function ( $path, $follow = false ) use ( &$add, $out, $excluded, $entry, $pad ) {
	foreach ( $excluded as $pattern ) {
		if ( fnmatch( $pattern, $path ) || fnmatch( $pattern, basename( $path ) ) ) {
			return;
		}
	}
	if ( ! $follow && is_link( $path ) ) {
		$entry( $path, '2', 0, readlink( $path ), 0777 );
		return;
	}
	$stat = stat( $path );
	if ( is_dir( $path ) ) {
		$entry( "$path/", '5', 0, '', $stat['mode'] & 0777, $stat['mtime'] );
		foreach ( array_diff( scandir( $path ), array( '.', '..' ) ) as $name ) {
			$add( "$path/$name" );
		}
		return;
	}
	$in = fopen( $path, 'rb' );
	if ( ! $in ) {
		fwrite( STDERR, "Studio skipped $path, which it can't read.\\n" );
		return;
	}
	$entry( $path, '0', $stat['size'], '', $stat['mode'] & 0777, $stat['mtime'] );
	// A file that changes while it's read still fills exactly the size its header says.
	$copied = stream_copy_to_stream( $in, $out, $stat['size'] );
	fwrite( $out, str_repeat( "\\0", $stat['size'] - $copied ) );
	fclose( $in );
	$pad( $stat['size'] );
};
while ( false !== ( $item = fgets( STDIN ) ) ) {
	if ( '' !== ( $item = rtrim( $item, "\\n" ) ) ) {
		$follow = '/.' === substr( $item, -2 );
		$add( $follow ? substr( $item, 0, -2 ) : $item, $follow );
	}
}
fwrite( $out, str_repeat( "\\0", 1024 ) );`;

// The database WordPress connected to, which a db.php drop-in decides: `sqlite` when the SQLite
// driver loaded, `mysql` when the site is on MySQL, `mysql-marked` when it is on MySQL but WP-CLI's
// `db` commands, which go by a drop-in's text and DB_ENGINE rather than by what loaded, would take it
// for SQLite, and `other` for another drop-in, such as HyperDB's.
const DATABASE_ENGINE = `global $wpdb;
if ( class_exists( 'WP_SQLite_DB', false ) && $wpdb instanceof WP_SQLite_DB ) {
	$engine = 'sqlite';
} elseif ( $wpdb->dbh instanceof mysqli ) {
	$dropin = WP_CONTENT_DIR . '/db.php';
	$marked = ( defined( 'DB_ENGINE' ) && 'sqlite' === DB_ENGINE )
		|| defined( 'SQLITE_DB_DROPIN_VERSION' )
		|| ( is_file( $dropin ) && false !== strpos( (string) file_get_contents( $dropin ), 'SQLITE_DB_DROPIN_VERSION' ) );
	$engine = $marked ? 'mysql-marked' : 'mysql';
} else {
	$engine = 'other';
}
echo "studio-engine:$engine\\n";`;

/**
 * Shell functions for what scripts need beyond PHP, each using the server's own tool when it has one.
 * They need `studio_wp` (`inSite`).
 */
export const FALLBACKS = `studio_has() { command -v "$1" >/dev/null 2>&1; }
# Sets studio_db_engine to the database WordPress connected to, asking once a script.
studio_engine() {
	[ -z "\${studio_db_engine:-}" ] || return 0
	studio_db_engine=$(studio_wp eval ${ shellQuote( DATABASE_ENGINE ) })
	studio_db_engine=$(printf '%s\\n' "$studio_db_engine" | sed -n 's/^studio-engine://p' | tail -n 1)
}
# Whether WP-CLI's \`db\` command, with one of the client tools named, can do the work: on SQLite it
# can, and on MySQL when it takes the site for MySQL too and the server has the tool.
studio_wp_db() {
	[ "$studio_db_engine" = sqlite ] ||
		{ [ "$studio_db_engine" != mysql-marked ] && { studio_has "$1" || studio_has "$2"; }; }
}
# Writes the tables, comma-separated, to the file as SQL.
studio_export() {
	studio_engine
	if studio_wp_db mysqldump mariadb-dump; then studio_wp db export "$1" --tables="$2" >&2
	else STUDIO_FILE="$1" STUDIO_TABLES="$2" studio_wp eval ${ shellQuote( EXPORT_SQL ) } >&2; fi
}
# Runs the SQL on stdin.
studio_import() {
	studio_engine
	if studio_wp_db mysql mariadb; then studio_wp db import -
	else STUDIO_FILE= studio_wp eval ${ shellQuote( IMPORT_SQL ) }; fi
}
# Unpacks the .tar.gz into the folder.
studio_untar() {
	if studio_has tar && studio_has gzip; then tar -xzf "$1" -C "$2"
	else STUDIO_ARCHIVE="$1" STUDIO_TO="$2" studio_wp eval --skip-wordpress ${ shellQuote(
		EXTRACT_TAR
	) }; fi
}`;
