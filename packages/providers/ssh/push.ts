import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { pushChangesSchema, type PushChanges } from '../push-changes';
import { FALLBACKS } from './fallbacks';
import {
	inSite,
	requireSingleSite,
	shellQuote,
	syncFolder,
	uploadWpCli,
	withSsh,
	wpJson,
	type SshConnection,
} from './shell';
import type { SshTarget } from './address';
import type { PushContent, PushStatus } from '../types';
import type { Readable } from 'node:stream';

/*
 * A push runs in a folder of its own on the server, outside the site: the archive is uploaded and
 * unpacked there, the tables it replaces are backed up there, and so are the plugins and themes it
 * replaces. The last three pushes' folders stay, as backups.
 *
 * The database is imported into staging tables, which get the server's URL while the live site keeps
 * serving, then swapped in with one RENAME TABLE. Each plugin and theme in the archive replaces the
 * live one whole; uploads and other content are merged.
 */

const STAGING = 'studio_new_';

// The header of the SQLite plugin's own db.php drop-in, which Studio copies into its sites.
const SQLITE_DROPIN_MARKER = 'This file is auto-generated and copied from the sqlite plugin.';

function uploadScript( { path }: SshTarget, run: string ): string {
	return `set -e
umask 077
${ syncFolder( path, run ) }
mkdir -p "$dir"
ls -1dt "$base"/.studio-sync/push-* | tail -n +4 | while IFS= read -r old; do rm -rf "$old"; done
cat > "$dir/site.tar.gz"
printf '%s\\n' "$dir"`;
}

// What every later step starts with: in the site's folder, with WP-CLI and the push's folder at hand.
function prelude( site: SshConnection, wpCli: string, dir: string ): string {
	return `set -e
umask 022
${ inSite( site, wpCli ) }
${ FALLBACKS }
dir=${ shellQuote( dir ) }
# The shortest prefix of a table named …options: the core table's, not a plugin's.
source_prefix() { ls "$dir/site/sql" | sed -n 's/options\\.sql$//p' | awk '{ print length, $0 }' | sort -n | head -n 1 | cut -d ' ' -f 2-; }`;
}

function backupScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
rm -rf "$dir/site"
mkdir "$dir/site"
studio_untar "$dir/site.tar.gz" "$dir/site"
rm "$dir/site.tar.gz"
[ -d "$dir/site/sql" ] || exit 0
from=$(source_prefix)
[ -n "$from" ] || { echo 'Error: The pushed database has no options table.' >&2; exit 1; }
prefix=$(studio_wp db prefix)
existing=,$(studio_wp db tables --all-tables-with-prefix --format=csv),
tables=
for file in "$dir"/site/sql/*.sql; do
	name=$(basename "$file" .sql)
	table=$prefix\${name#"$from"}
	case "$existing" in *",$table,"*) tables=$tables,$table ;; esac
done
[ -n "$tables" ] || exit 0
studio_export "$dir/backup.sql" "\${tables#,}"
if studio_has gzip; then gzip "$dir/backup.sql"; fi`;
}

// Each way a local URL of the pushed site is written, mapped to the server's URL in the same way. The
// local site may serve from another URL than its database holds (Studio sets it in WP_HOME), so both
// are replaced: the one in the archive's meta.json, and the staged database's own.
const URL_PAIRS = `global $wpdb;
$staging = '${ STAGING }';
$meta_file = getenv( 'STUDIO_META' );
$meta = $meta_file && is_file( $meta_file ) ? json_decode( file_get_contents( $meta_file ), true ) : null;
$locals = array( is_array( $meta ) && is_string( $meta['siteUrl'] ?? null ) ? $meta['siteUrl'] : '' );
if ( getenv( 'STUDIO_SOURCE_PREFIX' ) ) {
	$locals[] = $wpdb->get_var( "SELECT option_value FROM {$staging}options WHERE option_name = 'siteurl'" );
}
$bares = array();
foreach ( $locals as $local ) {
	if ( $local ) {
		$bares[] = preg_replace( '#^https?://#', '', untrailingslashit( $local ) );
	}
}
$bares = array_unique( $bares );
// The longer first, so one that starts with another isn't half replaced.
usort( $bares, function ( $a, $b ) { return strlen( $b ) - strlen( $a ); } );
$home = get_option( 'home' );
$ways = array(
	function ( $url ) { return $url; },
	function ( $url ) { return str_replace( array( ':', '/' ), array( '%3A', '%2F' ), $url ); },
	function ( $url ) { return str_replace( '/', '\\\\/', $url ); },
);
$pairs = array();
foreach ( $bares as $bare ) {
	foreach ( array( 'http://', 'https://' ) as $scheme ) {
		foreach ( $ways as $way ) {
			$pairs[ $way( $scheme . $bare ) ] = $way( $home );
		}
	}
}`;

// Gives the staging tables the server's URL wherever a local one is, the server's own home, site URL
// and roles option, and authors who are users of the server.
const FIT_TO_SERVER = `${ URL_PAIRS }
$tables = $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $staging ) . '%' ) );
foreach ( $pairs as $from => $to ) {
	WP_CLI::run_command(
		array_merge( array( 'search-replace', $from, $to ), $tables ),
		array( 'all-tables' => true )
	);
}
// The server keeps its own address, visibility (search engines and WordPress.com's Coming Soon) and
// Jetpack connection.
foreach ( array( 'home', 'siteurl', 'blog_public', 'wpcom_public_coming_soon', 'wpcom_coming_soon', 'jetpack_options', 'jetpack_private_options' ) as $option ) {
	$live = $wpdb->get_row( $wpdb->prepare( "SELECT option_value, autoload FROM {$wpdb->options} WHERE option_name = %s", $option ), ARRAY_A );
	$wpdb->delete( "{$staging}options", array( 'option_name' => $option ) );
	if ( $live ) {
		$wpdb->insert( "{$staging}options", array( 'option_name' => $option ) + $live );
	}
}
// Its connection needs the plugin itself: a site that doesn't have Jetpack locally would turn it off.
$active_plugins = function ( $options ) {
	global $wpdb;
	return (array) maybe_unserialize( $wpdb->get_var( "SELECT option_value FROM $options WHERE option_name = 'active_plugins'" ) );
};
$jetpack = 'jetpack/jetpack.php';
$plugins = array_filter( $active_plugins( "{$staging}options" ) );
if ( in_array( $jetpack, $active_plugins( $wpdb->options ), true ) && ! in_array( $jetpack, $plugins, true ) ) {
	$plugins[] = $jetpack;
	sort( $plugins );
	$wpdb->delete( "{$staging}options", array( 'option_name' => 'active_plugins' ) );
	$wpdb->insert( "{$staging}options", array( 'option_name' => 'active_plugins', 'option_value' => serialize( $plugins ), 'autoload' => 'yes' ) );
}
$wpdb->update(
	"{$staging}options",
	array( 'option_name' => $wpdb->prefix . 'user_roles' ),
	array( 'option_name' => getenv( 'STUDIO_SOURCE_PREFIX' ) . 'user_roles' )
);
// Users aren't pushed, so posts by an author the server doesn't have go to its first administrator.
$admins = get_users( array( 'role' => 'administrator', 'orderby' => 'ID', 'number' => 1, 'fields' => 'ID' ) );
if ( $admins && in_array( "{$staging}posts", $tables, true ) ) {
	$wpdb->query( $wpdb->prepare(
		"UPDATE {$staging}posts SET post_author = %d WHERE post_author <> 0 AND post_author NOT IN ( SELECT ID FROM {$wpdb->users} )",
		$admins[0]
	) );
}`;

// Gives the pushed themes and plugins the server's URL wherever a local one is: a block theme's
// template parts and patterns can hold absolute links, which the database's search-replace never sees.
const REPLACE_FILE_URLS = `${ URL_PAIRS }
$root = getenv( 'STUDIO_PUSHED_CONTENT' );
$types = array( 'php', 'html', 'htm', 'json', 'css', 'js', 'svg', 'xml', 'txt' );
foreach ( $pairs ? array( 'themes', 'plugins', 'mu-plugins' ) : array() as $folder ) {
	if ( ! is_dir( "$root/$folder" ) ) {
		continue;
	}
	$files = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( "$root/$folder", FilesystemIterator::SKIP_DOTS ) );
	foreach ( $files as $file ) {
		if ( $file->isLink() || ! $file->isFile() || ! in_array( strtolower( $file->getExtension() ), $types, true ) ) {
			continue;
		}
		$text = file_get_contents( $file->getPathname() );
		$replaced = strtr( $text, $pairs );
		if ( $replaced !== $text ) {
			file_put_contents( $file->getPathname(), $replaced );
		}
	}
}`;

// Drops staging tables a push that failed left behind.
const DROP_STAGING = `global $wpdb;
foreach ( $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( '${ STAGING }' ) . '%' ) ) as $table ) {
	$wpdb->query( "DROP TABLE \`$table\`" );
}`;

// Prints, as JSON, how the staging tables differ from the live ones they're about to replace
// (`PushChanges`), or nothing when a query fails. Values are compared as bytes, since the two sides'
// collations can differ.
const REPORT_CHANGES = `global $wpdb;
$staging = '${ STAGING }';
$option = function ( $prefix, $name ) {
	global $wpdb;
	return $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$prefix}options WHERE option_name = %s", $name ) );
};
$options = array();
foreach ( array( 'blogname', 'blogdescription', 'admin_email', 'stylesheet', 'default_comment_status' ) as $name ) {
	$before = $option( $wpdb->prefix, $name );
	$after = $option( $staging, $name );
	if ( $before !== $after ) {
		$text = function ( $value ) { return null === $value ? null : wp_specialchars_decode( $value, ENT_QUOTES ); };
		$options[] = array( 'name' => $name, 'before' => $text( $before ), 'after' => $text( $after ) );
	}
}
$before = array_filter( (array) maybe_unserialize( $option( $wpdb->prefix, 'active_plugins' ) ) );
$after = array_filter( (array) maybe_unserialize( $option( $staging, 'active_plugins' ) ) );
$plugins = array(
	'activated' => array_values( array_diff( $after, $before ) ),
	'deactivated' => array_values( array_diff( $before, $after ) ),
);
// An item keeps its ID through a pull and a push, but two sites that were never synced use the same
// IDs for different items. So the same item also shares one of the first list's values, and it was
// updated when any value of either list differs.
$kinds = array(
	'posts' => array(
		"SELECT ID AS id, post_type AS type, post_date, post_name, post_title, post_content, post_excerpt, post_status, post_author, post_parent, menu_order, post_modified_gmt FROM {prefix}posts WHERE post_status NOT IN ( 'auto-draft', 'trash' ) AND post_type NOT IN ( 'revision', 'customize_changeset', 'oembed_cache', 'user_request' )",
		array( 'post_date', 'post_name', 'post_title' ),
		array( 'post_content', 'post_excerpt', 'post_status', 'post_author', 'post_parent', 'menu_order', 'post_modified_gmt' ),
	),
	'term_taxonomy' => array(
		"SELECT x.term_id AS id, x.taxonomy AS type, t.name, t.slug, x.description, x.parent FROM {prefix}term_taxonomy x JOIN {prefix}terms t ON t.term_id = x.term_id WHERE x.taxonomy NOT IN ( 'nav_menu', 'link_category', 'post_format', 'wp_theme', 'wp_template_part_area' )",
		array( 'name', 'slug' ),
		array( 'description', 'parent' ),
	),
	'comments' => array(
		"SELECT comment_ID AS id, 'comment' AS type, comment_date, comment_content, comment_approved FROM {prefix}comments WHERE comment_approved IN ( '0', '1' )",
		array( 'comment_date' ),
		array( 'comment_content', 'comment_approved' ),
	),
);
$content = array();
foreach ( $kinds as $table => list( $select, $identity, $values ) ) {
	if ( ! $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $staging . $table ) ) ) ) {
		continue;
	}
	$old = '( ' . str_replace( '{prefix}', $wpdb->prefix, $select ) . ' )';
	$new = '( ' . str_replace( '{prefix}', $staging, $select ) . ' )';
	$equal = function ( $column ) { return "CAST( a.$column AS BINARY ) = CAST( b.$column AS BINARY )"; };
	$shared = array();
	foreach ( $identity as $column ) {
		$shared[] = "( CAST( a.$column AS BINARY ) <> '' AND " . $equal( $column ) . ' )';
	}
	$same = 'a.id = b.id AND ' . $equal( 'type' ) . ' AND ( ' . implode( ' OR ', $shared ) . ' )';
	$unchanged = implode( ' AND ', array_map( $equal, array_merge( $identity, $values ) ) );
	$queries = array(
		'added' => "$new a LEFT JOIN $old b ON $same WHERE b.id IS NULL",
		'updated' => "$new a JOIN $old b ON $same WHERE NOT ( $unchanged )",
		'removed' => "$old a LEFT JOIN $new b ON $same WHERE b.id IS NULL",
	);
	foreach ( $queries as $change => $from ) {
		foreach ( (array) $wpdb->get_results( "SELECT a.type AS type, COUNT(*) AS total FROM $from GROUP BY a.type" ) as $row ) {
			$content[ $row->type ] = ( $content[ $row->type ] ?? array( 'type' => $row->type, 'added' => 0, 'updated' => 0, 'removed' => 0 ) );
			$content[ $row->type ][ $change ] = (int) $row->total;
		}
		if ( $wpdb->last_error ) {
			exit;
		}
	}
}
echo "\\n" . wp_json_encode( array( 'options' => $options, 'plugins' => $plugins, 'content' => array_values( $content ) ) ) . "\\n";`;

// Swaps the staging tables in, in one RENAME TABLE, and drops the tables they replaced.
const SWAP_TABLES = `global $wpdb;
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
if ( $old ) {
	$wpdb->query( 'DROP TABLE IF EXISTS ' . implode( ', ', $old ) );
}
if ( $renames && false === $wpdb->query( 'RENAME TABLE ' . implode( ', ', $renames ) ) ) {
	WP_CLI::error( $wpdb->last_error );
}
if ( $old ) {
	$wpdb->query( 'DROP TABLE ' . implode( ', ', $old ) );
}`;

function applyScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
content=${ shellQuote( site.contentDir ) }
tick=$(printf '\\140')
export STUDIO_META="$dir/site/meta.json"
if [ -d "$dir/site/sql" ]; then
	export STUDIO_SOURCE_PREFIX="$(source_prefix)"
	studio_wp eval ${ shellQuote( DROP_STAGING ) }
	# Older SQLite exports omit the time zone. Newer ones save it in @OLD_TIME_ZONE.
	{
		echo "SET @STUDIO_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00';"
		for file in "$dir"/site/sql/*.sql; do
			sed -E "s/^(DROP TABLE IF EXISTS|CREATE TABLE|INSERT INTO) \${tick}\${STUDIO_SOURCE_PREFIX}/\\1 \${tick}${ STAGING }/" "$file"
		done
		echo 'SET TIME_ZONE=@STUDIO_TIME_ZONE;'
	} | studio_import
	studio_wp eval ${ shellQuote( FIT_TO_SERVER ) }
fi
if [ -d "$dir/site/wp-content" ]; then
	# The server's caching drop-ins belong to its host.
	rm -f "$dir/site/wp-content/advanced-cache.php" "$dir/site/wp-content/object-cache.php"
	export STUDIO_PUSHED_CONTENT="$dir/site/wp-content"
	studio_wp eval ${ shellQuote( REPLACE_FILE_URLS ) }
	for item in "$dir"/site/wp-content/plugins/* "$dir"/site/wp-content/themes/*; do
		[ -e "$item" ] || continue
		rel=\${item#"$dir/site/wp-content/"}
		live=$content/$rel
		# The host manages what it links in, and may not let the site's user move it.
		if [ -L "$live" ]; then rm -rf "$item"; continue; fi
		rm -rf "$live.studio-new" "$live.studio-old"
		mkdir -p "$(dirname "$live")" "$(dirname "$dir/old/$rel")"
		mv "$item" "$live.studio-new"
		[ ! -e "$live" ] || mv "$live" "$live.studio-old"
		mv "$live.studio-new" "$live"
		[ ! -e "$live.studio-old" ] || mv "$live.studio-old" "$dir/old/$rel"
	done
	cp -R "$dir/site/wp-content/." "$content/"
fi
if [ -d "$dir/site/sql" ]; then
	# Only a report: the push goes on without it.
	studio_wp eval ${ shellQuote( REPORT_CHANGES ) } || true
	studio_wp eval ${ shellQuote( SWAP_TABLES ) }
fi
# A SQLite drop-in on a site that runs on MySQL loaded nothing, but leads WP-CLI's \`db\` commands to
# take the site for SQLite, and would switch it to an empty database if the SQLite plugin came back.
studio_engine
if [ "$studio_db_engine" = mysql-marked ] && [ -f "$content/db.php" ] &&
	grep -qF ${ shellQuote( SQLITE_DROPIN_MARKER ) } "$content/db.php"; then
	mkdir -p "$dir/old"
	mv "$content/db.php" "$dir/old/db.php"
fi`;
}

function finishScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
rm -rf "$dir/site"
studio_wp cache flush`;
}

/**
 * Sends the site's archive to the server and applies it, reporting each step. Only the upload can be
 * cancelled: after it, the live site is about to change. Resolves with what changed, when the push
 * sent the database and the server could compare it.
 */
export async function pushOverSsh(
	site: SshConnection,
	content: PushContent,
	onStatus: ( status: PushStatus ) => void,
	signal?: AbortSignal
): Promise< { changes?: PushChanges } > {
	requireSingleSite( site );
	if ( content.kind !== 'archive' ) {
		throw new RemoteSiteError( __( 'Studio pushes a site over SSH as an archive.' ) );
	}
	const archive = content.file as Readable;
	onStatus( { phase: 'uploading' } );
	return withSsh( site, async ( ssh ) => {
		const wpCli = await uploadWpCli( ssh, site );
		// Counting the bytes starts the archive flowing, so it starts with the upload.
		let sent = 0;
		archive.on( 'data', ( chunk: Buffer ) => {
			sent += chunk.length;
			onStatus( { phase: 'uploading', progress: ( sent / content.size ) * 100 } );
		} );
		const output = await ssh.transfer( uploadScript( site, `push-${ Date.now() }` ), {
			stdin: archive,
			signal,
		} );
		const dir = output.trim().split( '\n' ).pop()!;
		onStatus( { phase: 'creatingRemoteBackup' } );
		await ssh.run( backupScript( site, wpCli, dir ) );
		onStatus( { phase: 'applyingChanges' } );
		const changes = pushChangesSchema.safeParse(
			wpJson( await ssh.run( applyScript( site, wpCli, dir ) ) )
		);
		onStatus( { phase: 'finishing' } );
		await ssh.run( finishScript( site, wpCli, dir ) );
		return changes.success ? { changes: changes.data } : {};
	} );
}
