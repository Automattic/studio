import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../errors';
import { shellQuote, wpJson } from './shell';

/*
 * Finds what would stop a push partway, before it changes the live site: files and folders the SSH
 * user can't replace, and a disk without room for what the push adds.
 *
 * It also drops from the pushed copy what needs no change: must-use plugins the host links in, and
 * what the user can't write but the server has already, as after a pull.
 */
const CHECK = `ini_set( 'display_errors', 'stderr' );
$from = getenv( 'STUDIO_PUSHED_CONTENT' );
$live = getenv( 'STUDIO_LIVE_CONTENT' );
$blocked = array();
$needed = 0;
$names = function ( $folder ) {
	return is_dir( $folder ) ? array_values( array_diff( scandir( $folder ), array( '.', '..' ) ) ) : array();
};
$is_folder = function ( $path ) {
	return is_dir( $path ) && ! is_link( $path );
};
$same_file = function ( $a, $b ) {
	return is_file( $a ) && is_file( $b ) && filesize( $a ) === filesize( $b ) && is_readable( $b ) && md5_file( $a ) === md5_file( $b );
};
$same = function ( $a, $b ) use ( &$same, $names, $is_folder, $same_file ) {
	if ( ! $is_folder( $a ) || ! $is_folder( $b ) ) {
		return ! is_dir( $a ) && ! is_dir( $b ) && $same_file( $a, $b );
	}
	if ( ! is_readable( $b ) || $names( $a ) !== $names( $b ) ) {
		return false;
	}
	foreach ( $names( $a ) as $name ) {
		if ( ! $same( "$a/$name", "$b/$name" ) ) {
			return false;
		}
	}
	return true;
};
$remove = function ( $path ) use ( &$remove, $names, $is_folder ) {
	if ( ! $is_folder( $path ) ) {
		return unlink( $path );
	}
	foreach ( $names( $path ) as $name ) {
		$remove( "$path/$name" );
	}
	rmdir( $path );
};
$size = function ( $path ) use ( &$size, $names, $is_folder ) {
	if ( ! $is_folder( $path ) ) {
		return is_link( $path ) ? 0 : filesize( $path );
	}
	$total = 0;
	foreach ( $names( $path ) as $name ) {
		$total += $size( "$path/$name" );
	}
	return $total;
};
// The first folder in the tree whose entries the user can't move or remove.
$stuck = function ( $path ) use ( &$stuck, $names, $is_folder ) {
	if ( ! $is_folder( $path ) ) {
		return is_link( $path ) || is_readable( $path ) ? null : $path;
	}
	if ( ! is_readable( $path ) || ! is_writable( $path ) || ! is_executable( $path ) ) {
		return $path;
	}
	foreach ( $names( $path ) as $name ) {
		$found = $stuck( "$path/$name" );
		if ( null !== $found ) {
			return $found;
		}
	}
	return null;
};
// The folder that would get a new entry at the path, when the user can't write to it.
$closed = function ( $path ) {
	do {
		$path = dirname( $path );
	} while ( ! file_exists( $path ) && dirname( $path ) !== $path );
	return is_dir( $path ) && is_writable( $path ) ? null : $path;
};
// The server's caching drop-ins belong to its host.
foreach ( array( 'advanced-cache.php', 'object-cache.php' ) as $dropin ) {
	if ( is_file( "$from/$dropin" ) ) {
		unlink( "$from/$dropin" );
	}
}
foreach ( array( 'plugins', 'themes' ) as $kind ) {
	foreach ( $names( "$from/$kind" ) as $name ) {
		// A push replaces what isn't hidden, and leaves alone what the host links in.
		if ( '.' === $name[0] || is_link( "$live/$kind/$name" ) ) {
			continue;
		}
		$target = "$live/$kind/$name";
		$problem = $closed( $target );
		if ( null === $problem && file_exists( $target ) ) {
			$problem = $stuck( $target );
		}
		if ( null === $problem ) {
			$needed += $size( "$from/$kind/$name" );
		} elseif ( $same( "$from/$kind/$name", $target ) ) {
			$remove( "$from/$kind/$name" );
		} else {
			$blocked[] = $problem;
		}
	}
}
foreach ( $names( "$from/mu-plugins" ) as $name ) {
	if ( is_link( "$live/mu-plugins/$name" ) ) {
		$remove( "$from/mu-plugins/$name" );
	}
}
$merge = function ( $path ) use ( &$merge, &$blocked, &$needed, $from, $live, $names, $is_folder, $same_file, $closed ) {
	foreach ( $names( "$from$path" ) as $name ) {
		$file = "$path/$name";
		if ( in_array( $path, array( '/plugins', '/themes' ), true ) && '.' !== $name[0] ) {
			continue;
		}
		if ( $is_folder( "$from$file" ) ) {
			$merge( $file );
			continue;
		}
		$exists = file_exists( "$live$file" );
		$problem = $exists ? ( is_writable( "$live$file" ) ? null : "$live$file" ) : $closed( "$live$file" );
		if ( null === $problem ) {
			$needed += max( 0, filesize( "$from$file" ) - ( $exists ? filesize( "$live$file" ) : 0 ) );
		} elseif ( $exists && $same_file( "$from$file", "$live$file" ) ) {
			unlink( "$from$file" );
		} else {
			$blocked[] = $problem;
		}
	}
};
$merge( '' );
$blocked = array_values( array_unique( $blocked ) );
$free = function_exists( 'disk_free_space' ) ? @disk_free_space( $live ) : false;
echo json_encode(
	array(
		'blocked' => array_slice( $blocked, 0, 3 ),
		'blockedCount' => count( $blocked ),
		'needed' => $needed,
		'free' => false === $free ? null : $free,
	),
	JSON_INVALID_UTF8_SUBSTITUTE
), "\\n";`;

const checkSchema = z.object( {
	blocked: z.array( z.string() ),
	blockedCount: z.number(),
	needed: z.number(),
	// Null when the server doesn't say.
	free: z.number().nullable(),
} );

// Shell lines for a script that has `$dir` and `$content`, printing what `assertCanApply` reads.
export const CHECK_PUSHED_CONTENT = `if [ -d "$dir/site/wp-content" ]; then
	STUDIO_PUSHED_CONTENT="$dir/site/wp-content" STUDIO_LIVE_CONTENT="$content" studio_wp eval --skip-wordpress ${ shellQuote(
		CHECK
	) }
fi`;

const megabytes = ( bytes: number ) => Math.ceil( bytes / 1024 ** 2 );

// Throws when the check found something that would stop the push partway.
export function assertCanApply( output: string ): void {
	if ( ! output.trim() ) {
		return;
	}
	const { blocked, blockedCount, needed, free } = checkSchema.parse( wpJson( output ) );
	if ( blockedCount ) {
		throw new RemoteSiteError(
			sprintf(
				// translators: %s: paths on a server, one per line
				__(
					'The live site wasn’t changed: the SSH user can’t replace some of its files. Give it write access on the server, or leave them out of the push.\n%s'
				),
				[ ...blocked, ...( blockedCount > blocked.length ? [ '…' ] : [] ) ].join( '\n' )
			),
			'ssh_not_writable'
		);
	}
	if ( free !== null && needed > free ) {
		throw new RemoteSiteError(
			sprintf(
				// translators: 1: and 2: sizes in megabytes, such as 120
				__(
					'The live site wasn’t changed: the push needs %1$d MB on the server, which has %2$d MB free.'
				),
				megabytes( needed ),
				Math.floor( free / 1024 ** 2 )
			),
			'disk_full'
		);
	}
}
