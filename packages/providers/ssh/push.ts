import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { FALLBACKS } from './fallbacks';
import { assertCanApply, CHECK_PUSHED_CONTENT } from './preflight';
import {
	inSite,
	requireSingleSite,
	shellQuote,
	syncFolder,
	uploadWpCli,
	withSsh,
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
 *
 * Before it changes the live site, the push checks that it can write everything it will replace. If
 * it still fails before the tables are swapped, it puts the live plugins and themes back.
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
# Without this, uploads that fill the disk would each leave a part of the site on it.
trap 'rm -rf "$dir"' EXIT
cat > "$dir/site.tar.gz"
trap - EXIT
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

function unpackScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
content=${ shellQuote( site.contentDir ) }
mkdir "$dir/site"
studio_untar "$dir/site.tar.gz" "$dir/site"
rm "$dir/site.tar.gz"
# The server's caching drop-ins belong to its host.
rm -f "$dir/site/wp-content/advanced-cache.php" "$dir/site/wp-content/object-cache.php"
${ CHECK_PUSHED_CONTENT }`;
}

function backupScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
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
// The server keeps its own address, visibility (search engines and WordPress.com's Coming Soon),
// admin email, and Jetpack connection and modules.
foreach ( array( 'home', 'siteurl', 'blog_public', 'wpcom_public_coming_soon', 'wpcom_coming_soon', 'admin_email', 'new_admin_email', 'jetpack_options', 'jetpack_private_options', 'jetpack_active_modules' ) as $option ) {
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

// Leaves the live site as it was when the script fails before the tables are swapped, but for what it
// merged: puts back the plugins and themes `$dir/site/staged` lists, then removes the push's folder.
function putBack(): string {
	return `put_back() {
	status=$?
	trap - EXIT
	set +e
	failed=
	[ ! -f "$dir/site/staged" ] || while IFS= read -r rel; do
		live=$content/$rel
		rm -rf "$live.studio-new"
		if [ -e "$live.studio-old" ]; then old=$live.studio-old
		elif [ -e "$dir/old/$rel" ]; then old=$dir/old/$rel
		elif grep -qxF -e "$rel" "$dir/site/added" 2>/dev/null; then rm -rf "$live"; continue
		else continue; fi
		rm -rf "$live" && mv "$old" "$live" || failed=1
	done < "$dir/site/staged"
	# A move that stopped partway: the copy in the push's folder may be the whole one.
	[ ! -e "$dir/moving/item" ] || failed=1
	if [ -z "$failed" ]; then rm -rf "$dir"
	else printf '%s %s\\n' ${ shellQuote(
		__(
			'The push failed, and WordPress Studio couldn’t put back all of the live site’s plugins and themes. What it replaced is on the server, in:'
		)
	) } "$dir" >&2; fi
	exit "$status"
}
trap put_back EXIT`;
}

function applyScript( site: SshConnection, wpCli: string, dir: string ): string {
	return `${ prelude( site, wpCli, dir ) }
content=${ shellQuote( site.contentDir ) }
tick=$(printf '\\140')
export STUDIO_META="$dir/site/meta.json"
${ putBack() }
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
	export STUDIO_PUSHED_CONTENT="$dir/site/wp-content"
	studio_wp eval ${ shellQuote( REPLACE_FILE_URLS ) }
	# Merging adds to the live site, so it goes first: it takes the most room, and a failure here has
	# replaced no plugin or theme yet.
	mkdir -p "$dir/site/replace/plugins" "$dir/site/replace/themes"
	for item in "$dir"/site/wp-content/plugins/* "$dir"/site/wp-content/themes/*; do
		[ -e "$item" ] || continue
		rel=\${item#"$dir/site/wp-content/"}
		# The host manages what it links in, and may not let the site's user move it.
		if [ -L "$content/$rel" ]; then rm -rf "$item"; else mv "$item" "$dir/site/replace/$rel"; fi
	done
	for item in "$dir"/site/wp-content/* "$dir"/site/wp-content/.[!.]*; do
		[ -e "$item" ] || continue
		live=$content/\${item##*/}
		# Into the folder, so one that links elsewhere, such as shared uploads, keeps its link.
		if [ -d "$item" ] && [ ! -L "$item" ]; then mkdir -p "$live"; cp -R "$item/." "$live/"
		else cp -R "$item" "$live"; fi
	done
	for item in "$dir"/site/replace/plugins/* "$dir"/site/replace/themes/*; do
		[ -e "$item" ] || continue
		rel=\${item#"$dir/site/replace/"}
		live=$content/$rel
		rm -rf "$live.studio-new" "$live.studio-old"
		printf '%s\\n' "$rel" >> "$dir/site/staged"
		mv "$item" "$live.studio-new"
	done
	# Every copy is next to its live one, so renames replace them.
	touch "$dir/site/staged"
	while IFS= read -r rel; do
		live=$content/$rel
		if [ -e "$live" ]; then mv "$live" "$live.studio-old"
		else printf '%s\\n' "$rel" >> "$dir/site/added"; fi
		mv "$live.studio-new" "$live"
		[ -e "$live.studio-old" ] || continue
		# Under another name until it's whole: moving to another disk can fail partway.
		mkdir -p "$dir/moving" "$(dirname "$dir/old/$rel")"
		mv "$live.studio-old" "$dir/moving/item"
		mv "$dir/moving/item" "$dir/old/$rel"
	done < "$dir/site/staged"
fi
if [ -d "$dir/site/sql" ]; then
	studio_wp eval ${ shellQuote( SWAP_TABLES ) }
fi
trap - EXIT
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
rm -rf "$dir/site" "$dir/moving"
studio_wp cache flush`;
}

/**
 * Sends the site's archive to the server and applies it, reporting each step. Only the upload can be
 * cancelled: after it, the live site is about to change.
 */
export async function pushOverSsh(
	site: SshConnection,
	content: PushContent,
	onStatus: ( status: PushStatus ) => void,
	signal?: AbortSignal
): Promise< void > {
	requireSingleSite( site );
	if ( content.kind !== 'archive' ) {
		throw new RemoteSiteError( __( 'Studio pushes a site over SSH as an archive.' ) );
	}
	const archive = content.file as Readable;
	onStatus( { phase: 'uploading' } );
	await withSsh( site, async ( ssh ) => {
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
		try {
			assertCanApply( await ssh.run( unpackScript( site, wpCli, dir ) ) );
			await ssh.run( backupScript( site, wpCli, dir ) );
		} catch ( error ) {
			// Nothing changed, so there is nothing to keep, and the disk may be full.
			await ssh.run( `rm -rf ${ shellQuote( dir ) }` ).catch( () => undefined );
			throw error;
		}
		onStatus( { phase: 'applyingChanges' } );
		await ssh.run( applyScript( site, wpCli, dir ) );
		onStatus( { phase: 'finishing' } );
		await ssh.run( finishScript( site, wpCli, dir ) );
	} );
}
