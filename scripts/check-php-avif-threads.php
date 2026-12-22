<?php
/**
 * Fails when writing AVIFs with an alpha channel leaves encoder threads running.
 * See https://github.com/Automattic/studio/issues/7019.
 */

function count_threads(): int {
	$pid = getmypid();
	return PHP_OS_FAMILY === 'Darwin'
		? (int) shell_exec( "ps -M -p $pid | tail -n +2 | wc -l" )
		: count( glob( '/proc/self/task/*' ) );
}

function write_avif_with_alpha( string $path ): void {
	$image = new Imagick();
	$image->newPseudoImage( 512, 512, 'plasma:' );
	$image->setImageAlphaChannel( Imagick::ALPHACHANNEL_SET );
	$image->evaluateImage( Imagick::EVALUATE_MULTIPLY, 0.5, Imagick::CHANNEL_ALPHA );
	$image->setImageFormat( 'avif' );
	$image->writeImage( $path );
	$image->clear();
}

$path   = tempnam( sys_get_temp_dir(), 'avif' );
$before = count_threads();
for ( $i = 0; $i < 10; $i++ ) {
	write_avif_with_alpha( $path );
}
sleep( 1 );
$after = count_threads();
unlink( $path );

echo "Threads before: $before, after 10 AVIF writes: $after\n";
// ImageMagick may start a few threads once; a leak adds some on every write.
exit( $before > 0 && $after - $before < 10 ? 0 : 1 );
