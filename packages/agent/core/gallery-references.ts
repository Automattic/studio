import { FIND_ATTACHMENT, importChatMedia } from './chat-media';
import { evalWithData, openSite, type SiteAccessContext } from './site-access';
import type { GalleryChange, GallerySave } from '../protocol/gallery-edit';

// Both actions compare the current value before writing. In particular, undo
// must not restore a whole checkpoint or replace unrelated uses of the new file.
const WRITE = String.raw`
global $wpdb;
$to = (int) $data['attachmentId'];
$key = '_studio_image_edit_' . $data['id'];
$write = static function ( $post_id, $before, $after ) use ( $wpdb ) {
	// Don't run the surrounding markup through a different user's save filters.
	$now = current_time( 'mysql' );
	$changed = $wpdb->update( $wpdb->posts,
		array( 'post_content' => $after, 'post_modified' => $now, 'post_modified_gmt' => get_gmt_from_date( $now ) ),
		array( 'ID' => $post_id, 'post_content' => $before )
	);
	if ( $changed ) {
		clean_post_cache( $post_id );
		wp_save_post_revision( $post_id );
	}
	return (bool) $changed;
};`;

// Keep only the original URL and ID tokens and their positions on the site.
// Never put a copy of a private page into a chat.
const REPLACE = String.raw`${ WRITE }
${ FIND_ATTACHMENT }
$from = $find_attachment( $data['hash'] );
if ( ! $from || $from === $to ) {
	echo '0';
	return;
}
$url = wp_get_attachment_url( $from );
$new = wp_get_attachment_url( $to );
if ( ! $url || ! $new ) {
	WP_CLI::error( 'Missing image URL.' );
}
$urls = array( $url => $new );
$original = wp_get_original_image_url( $from );
if ( $original ) {
	$urls[ $original ] = $new;
}
$meta = wp_get_attachment_metadata( $from );
foreach ( $meta['sizes'] ?? array() as $size => $info ) {
	$urls[ dirname( $url ) . '/' . $info['file'] ] = wp_get_attachment_image_url( $to, $size ) ?: $new;
}
foreach ( $urls as $old => $replacement ) {
	$relative = wp_make_link_relative( $old );
	if ( $relative && '/' === $relative[0] ) {
		$urls[ $relative ] = wp_make_link_relative( $replacement );
	}
	$urls[ str_replace( '/', '\/', $old ) ] = str_replace( '/', '\/', $replacement );
}
$pattern = '~(?<=["\'\s(=,])(' . implode( '|', array_map( static fn( $value ) => preg_quote( $value, '~' ), array_keys( $urls ) ) ) . ')(?=["\'\s),?#]|$)~';
$pending = array();
$edits = array();
$featured = array();
// Avoid loading every page that happens to contain a small attachment number.
$posts = $wpdb->get_col( $wpdb->prepare(
	"SELECT DISTINCT p.ID FROM {$wpdb->posts} p
	LEFT JOIN {$wpdb->postmeta} m ON p.ID = m.post_id AND m.meta_key = '_thumbnail_id'
	WHERE p.post_type NOT IN ('revision','attachment') AND p.post_status IN ('publish','private','future','draft','pending')
	AND (m.meta_value = %s OR p.post_content LIKE %s OR p.post_content LIKE %s
		OR p.post_content LIKE %s OR p.post_content LIKE %s OR p.post_content LIKE %s)",
	(string) $from, '%' . $wpdb->esc_like( pathinfo( $original ?: $url, PATHINFO_FILENAME ) ) . '%',
	'%wp-image-' . $from . '%', '%id"%' . $from . '%', '%ids%' . $from . '%', '%data-attachment-id=%' . $from . '%'
) );
foreach ( $posts as $post_id ) {
	if ( $from === (int) get_post_meta( $post_id, '_thumbnail_id', true ) ) {
		$featured[] = $post_id;
	}
	$content = get_post_field( 'post_content', $post_id, 'raw' );
	$tokens = array();
	$uses = 0;
	// Scope numeric IDs to media attributes. A post, link or query block
	// can have an unrelated id with the exact same number.
	preg_match_all( '~<!-- wp:([\w/-]+)\s+.*?-->|<(?:img|source|a|figure|div|video|span)\b[^>]*>|\[gallery\b[^\]]*\]|url\([^)]*\)~is', $content, $parts, PREG_SET_ORDER | PREG_OFFSET_CAPTURE );
	foreach ( $parts as $part ) {
		list( $tag, $start ) = $part[0];
		$block = $part[1][0] ?? '';
		$previous = count( $tokens );
		$add = static function ( $regex, $replacement ) use ( &$tokens, $tag, $start ) {
			preg_match_all( $regex, $tag, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE );
			foreach ( $matches as $match ) {
				list( $old, $pos ) = $match[1];
				$tokens[ $start + $pos ] = array( $old, is_array( $replacement ) ? $replacement[ $old ] : $replacement );
			}
		};
		$add( $pattern, $urls );
		if ( $block ) {
			$field = array( 'image' => 'id', 'cover' => 'id', 'media-text' => 'mediaId', 'site-logo' => 'id' )[ $block ] ?? null;
			if ( $field ) {
				$add( '~"' . $field . '"\s*:\s*"?(' . $from . ')(?!\d)~', (string) $to );
			}
			$add( '~"backgroundImage"\s*:\s*\{[^{}]*?"id"\s*:\s*"?(' . $from . ')(?!\d)~', (string) $to );
		} else {
			$add( '~\sclass=["\'][^"\']*?\bwp-image-(' . $from . ')(?=["\'\s])~', (string) $to );
			$add( '~\bdata-attachment-id=["\'](' . $from . ')["\']~', (string) $to );
		}
		if ( 'gallery' === $block || str_starts_with( $tag, '[gallery' ) ) {
			preg_match_all( '~(?:"ids"\s*:\s*\[|ids\s*=\s*["\'])([\d,\s]+)~', $tag, $lists, PREG_OFFSET_CAPTURE );
			foreach ( $lists[1] as list( $list, $offset ) ) {
				preg_match_all( '~\b' . $from . '\b~', $list, $ids, PREG_OFFSET_CAPTURE );
				foreach ( $ids[0] as list( $old, $pos ) ) {
					$tokens[ $start + $offset + $pos ] = array( $old, (string) $to );
				}
			}
		}
		// One image can have a block ID, an img class and several responsive URLs.
		if ( count( $tokens ) > $previous && preg_match( '~^<img\b|^\[gallery\b|/-->$~i', $tag ) ) {
			++$uses;
		}
	}
	if ( ! $tokens ) {
		continue;
	}
	ksort( $tokens );
	$after = '';
	$undo = array();
	$cursor = 0;
	foreach ( $tokens as $offset => list( $old, $value ) ) {
		$after .= substr( $content, $cursor, $offset - $cursor );
		$undo[] = array( strlen( $after ), strlen( $value ), $old );
		$after .= $value;
		$cursor = $offset + strlen( $old );
	}
	$after .= substr( $content, $cursor );
	$edits[ $post_id ] = array( hash( 'sha256', $content ), hash( 'sha256', $after ), array_reverse( $undo ) );
	$pending[ $post_id ] = array( $content, $after, max( 1, $uses ) );
}
$logo = $from === (int) get_theme_mod( 'custom_logo' ) ? get_stylesheet() : '';
$icon = $from === (int) get_option( 'site_icon' );
if ( ! $edits && ! $featured && ! $logo && ! $icon ) {
	echo '0';
	return;
}
if ( ! add_post_meta( $to, $key, wp_slash( compact( 'from', 'edits', 'featured', 'logo', 'icon' ) ), true ) ) {
	WP_CLI::error( 'Could not save the image undo data.' );
}
$count = 0;
$failed = false;
foreach ( $pending as $post_id => list( $before, $after, $uses ) ) {
	if ( $write( $post_id, $before, $after ) ) {
		$count += $uses;
	} else {
		$failed = true;
		unset( $edits[ $post_id ] );
	}
}
foreach ( $featured as $index => $post_id ) {
	if ( update_post_meta( $post_id, '_thumbnail_id', $to, $from ) ) {
		++$count;
	} else {
		$failed = true;
		unset( $featured[ $index ] );
	}
}
if ( $logo && ! set_theme_mod( 'custom_logo', $to ) ) {
	$failed = true;
	$logo = '';
}
if ( $icon && ! update_option( 'site_icon', $to ) ) {
	$failed = true;
	$icon = false;
}
$count += (int) (bool) $logo + (int) $icon;
if ( ! $count ) {
	delete_post_meta( $to, $key );
} elseif ( $failed ) {
	update_post_meta( $to, $key, wp_slash( compact( 'from', 'edits', 'featured', 'logo', 'icon' ) ) );
}
echo wp_json_encode( compact( 'count', 'failed' ) );`;

const UNDO = String.raw`${ WRITE }
$change = get_post_meta( $to, $key, true );
if ( ! $change || ! wp_attachment_is_image( $change['from'] ) || ! is_file( get_attached_file( $change['from'] ) ) ) {
	echo 'false';
	return;
}
$from = $change['from'];
$pending = array();
foreach ( $change['edits'] as $post_id => list( $before, $after, $patch ) ) {
	$content = get_post_field( 'post_content', $post_id, 'raw' );
	$hash = hash( 'sha256', $content );
	if ( $before === $hash ) {
		continue;
	}
	if ( $after !== $hash ) {
		echo 'false';
		return;
	}
	$restored = $content;
	foreach ( $patch as list( $offset, $length, $original ) ) {
		$restored = substr_replace( $restored, $original, $offset, $length );
	}
	if ( hash( 'sha256', $restored ) !== $before ) {
		echo 'false';
		return;
	}
	$pending[ $post_id ] = array( $content, $restored );
}
$featured = array();
foreach ( $change['featured'] as $post_id ) {
	$current = (int) get_post_meta( $post_id, '_thumbnail_id', true );
	if ( $current === $from ) {
		continue;
	}
	if ( $current !== $to ) {
		echo 'false';
		return;
	}
	$featured[] = $post_id;
}
if ( ( $change['logo'] && ( $change['logo'] !== get_stylesheet() || $to !== (int) get_theme_mod( 'custom_logo' ) ) ) ||
	( $change['icon'] && $to !== (int) get_option( 'site_icon' ) ) ) {
	echo 'false';
	return;
}
$ok = true;
foreach ( $pending as $post_id => list( $before, $after ) ) {
	$ok = $write( $post_id, $before, $after ) && $ok;
}
foreach ( $featured as $post_id ) {
	$ok = update_post_meta( $post_id, '_thumbnail_id', $from, $to ) && $ok;
}
if ( $change['logo'] ) {
	$ok = set_theme_mod( 'custom_logo', $from ) && $ok;
}
if ( $change['icon'] ) {
	$ok = update_option( 'site_icon', $from ) && $ok;
}
if ( $ok ) {
	delete_post_meta( $to, $key );
}
echo wp_json_encode( $ok );`;

export function galleryEditInstructions( variation: string ) {
	return (
		'WordPress Studio saves the edit in chat and preserves the original. With an active site it also saves to the Media Library and updates existing uses automatically. Do not manually replace references or claim how many uses changed. If the user requests a separate version, a crop for a particular placement, or no site changes, write only to ' +
		JSON.stringify( variation ) +
		' instead. That creates a variation without replacing any uses.'
	);
}

export async function saveGalleryEdit(
	context: SiteAccessContext,
	path: string,
	image: { name: string; bytes: Uint8Array },
	original?: Uint8Array
): Promise< GallerySave > {
	let attachmentId: number;
	try {
		const [ result ] = await importChatMedia( context, path, [ image ] );
		if ( ! result || 'error' in result || ! result.id || ! result.url ) return 'import-failed';
		attachmentId = result.id;
	} catch {
		return 'import-failed';
	}
	if ( ! original ) return { count: 0 };
	try {
		const digest = await crypto.subtle.digest( 'SHA-256', new Uint8Array( original ) );
		const hash = Array.from( new Uint8Array( digest ), ( byte ) =>
			byte.toString( 16 ).padStart( 2, '0' )
		).join( '' );
		const change = { id: crypto.randomUUID(), attachmentId };
		const output = await evalWithData( await openSite( context, path ), REPLACE, {
			...change,
			hash,
		} );
		const result = JSON.parse( output.trim().split( '\n' ).at( -1 )! );
		if ( result === 0 ) return { count: 0 };
		if ( ! Number.isSafeInteger( result.count ) || result.count < 1 )
			return { count: 0, failed: true };
		context.host.ui?.reloadPreview();
		return { count: result.count, change, failed: result.failed };
	} catch {
		return { count: 0, failed: true };
	}
}

export async function undoGalleryEdit(
	context: SiteAccessContext,
	path: string,
	change: GalleryChange
) {
	const output = await evalWithData( await openSite( context, path ), UNDO, change );
	return output.trim().split( '\n' ).at( -1 ) === 'true';
}
