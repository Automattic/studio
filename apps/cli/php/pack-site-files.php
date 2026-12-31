<?php
/**
 * Packs a site's PHP files for packed-files.php. Reads what to pack as JSON from standard input.
 *
 * The site itself listed the files, so open_basedir keeps this from reading any others.
 */
$input = json_decode( stream_get_contents( STDIN ), true );
$index = $input['index'];
$dir   = dirname( $index );
if ( false === ini_set( 'open_basedir', $input['site'] . PATH_SEPARATOR . $dir ) ) {
	exit( 1 );
}

$name  = 'packed-files-' . bin2hex( random_bytes( 6 ) ) . '.zip';
$zip   = new ZipArchive();
$files = array();
if ( true !== $zip->open( "$dir/$name", ZipArchive::CREATE ) ) {
	exit( 1 );
}
foreach ( $input['files'] as $position => $file ) {
	// It can hold passwords and keys, which shouldn't be copied out of the site.
	if ( 0 === strcasecmp( basename( $file ), 'wp-config.php' ) ) {
		continue;
	}
	clearstatcache();
	$stat = @stat( $file );
	// A file changed this very moment could change again without its modified time showing it.
	if ( ! $stat || $stat['mtime'] > time() - 2 ) {
		continue;
	}
	// Antivirus software blocks the read of a file it finds a threat in, which leaves it out.
	$contents = @file_get_contents( $file );
	if ( false === $contents || strlen( $contents ) !== $stat['size'] ) {
		continue;
	}
	$zip->addFromString( "$position.php", $contents );
	$files[ strtr( $file, '\\', '/' ) ] = array( "$position.php", $stat['mtime'], $stat['size'], md5( $contents ) );
}
if ( ! $files || ! $zip->close() ) {
	exit( 1 );
}

$json = json_encode( array( 'zip' => $name, 'files' => $files ) );
if ( ! $json || ! file_put_contents( "$index.new", $json ) || ! rename( "$index.new", $index ) ) {
	unlink( "$dir/$name" );
	exit( 1 );
}
// Older ZIPs, and the partial ones of packing that was stopped.
foreach ( scandir( $dir ) as $old ) {
	if ( $old !== $name && preg_match( '/^packed-files-\w+\.zip/', $old ) ) {
		@unlink( "$dir/$old" );
	}
}
