<?php

/**
 * Image sizes made on request, for the router.
 *
 * WordPress.com and VIP don't store image sizes: their edge makes `name-WxH.ext` from the
 * original when it's requested. Content pulled or imported from them links to those sizes, so
 * Studio makes them the same way. They go in wp-content/cache, which push leaves out, so the
 * remote never receives them.
 */

/**
 * Serves `$path`, a missing size of an upload, made from its original. Returns false when it
 * can't, so the request goes on to WordPress.
 */
function studio_serve_missing_image_size( string $root, string $path ): bool {
	if (
		! ( extension_loaded( 'imagick' ) || extension_loaded( 'gd' ) )
		|| ! preg_match( '#^/wp-content/uploads/(.+)-(\d+)x(\d+)\.(jpe?g|png|gif|webp)$#i', $path, $matches )
	) {
		return false;
	}
	list( , $stem, $width, $height, $extension ) = $matches;
	$width  = (int) $width;
	$height = (int) $height;

	$uploads  = realpath( $root . '/wp-content/uploads' );
	$original = $uploads ? studio_find_original_image( $uploads, $stem, $extension ) : false;
	if ( ! $original || $width < 1 || $height < 1 ) {
		return false;
	}

	// Named after the original's real folder, so the request path can't point the write elsewhere.
	$cached = $root . '/wp-content/cache/studio-image-sizes'
		. str_replace( DIRECTORY_SEPARATOR, '/', substr( dirname( $original ), strlen( $uploads ) ) )
		. '/' . basename( $path );
	if (
		( ! is_file( $cached ) || filemtime( $cached ) < filemtime( $original ) )
		&& ! studio_make_image_size( $original, $width, $height, $cached )
	) {
		return false;
	}

	$extension = strtolower( $extension );
	header( 'Content-Type: image/' . ( 'jpg' === $extension ? 'jpeg' : $extension ) );
	header( 'Content-Length: ' . filesize( $cached ) );
	readfile( $cached );
	return true;
}

/**
 * The upload a size was made from: `name.ext`, or WordPress's `name-scaled.ext` copy of a large
 * upload. Only a file inside uploads counts.
 */
function studio_find_original_image( string $uploads, string $stem, string $extension ) {
	foreach ( array( "$stem.$extension", "$stem-scaled.$extension" ) as $candidate ) {
		$original = realpath( $uploads . '/' . $candidate );
		if ( $original && is_file( $original ) && str_starts_with( $original, $uploads . DIRECTORY_SEPARATOR ) ) {
			return $original;
		}
	}
	return false;
}

/**
 * Writes `$original` scaled to cover `$width` × `$height` and cropped to it around the center, as
 * WordPress crops sizes. A proportional size already has the original's shape, so it isn't cut.
 * Never upscales. Uses Imagick when it's loaded, as WordPress prefers it too, and GD otherwise.
 */
function studio_make_image_size( string $original, int $width, int $height, string $target ): bool {
	$size = @getimagesize( $original );
	// A photo stored sideways swaps its sides once turned upright, so only its longer side can rule
	// a size out before it's loaded.
	if ( ! $size || max( $width, $height ) > max( $size[0], $size[1] ) ) {
		return false;
	}

	$format = match ( strtolower( pathinfo( $target, PATHINFO_EXTENSION ) ) ) {
		'png' => 'png',
		'gif' => 'gif',
		'webp' => 'webp',
		default => 'jpeg',
	};
	$data = null;
	if ( extension_loaded( 'imagick' ) ) {
		$data = studio_resize_image_with_imagick( $original, $width, $height, $format );
	}
	if ( null === $data && extension_loaded( 'gd' ) ) {
		$data = studio_resize_image_with_gd( $original, $width, $height, $format );
	}
	if ( null === $data ) {
		return false;
	}

	if ( ! is_dir( dirname( $target ) ) ) {
		@mkdir( dirname( $target ), 0777, true );
	}
	// Written aside, then renamed, so a worker serving the same size never reads half a file.
	$temporary = $target . '.' . getmypid() . '.tmp';
	if ( false !== @file_put_contents( $temporary, $data ) && @rename( $temporary, $target ) ) {
		return true;
	}
	@unlink( $temporary );
	return false;
}

/**
 * `$original` turned upright, resized and cropped with Imagick, encoded as `$format`, or null when
 * Imagick can't read it or it's smaller than the size.
 */
function studio_resize_image_with_imagick( string $original, int $width, int $height, string $format ): ?string {
	try {
		$images = new Imagick( $original );
		// Only an animated GIF has more frames, and GD keeps only the first one too.
		$images->setFirstIterator();
		$image = $images->getImage();
		// Turns a photo stored sideways upright, as the EXIF orientation tag says, and resets the tag.
		$image->autoOrient();
		if ( $width > $image->getImageWidth() || $height > $image->getImageHeight() ) {
			return null;
		}
		$image->cropThumbnailImage( $width, $height );
		$image->setImagePage( 0, 0, 0, 0 );
		$image->setImageFormat( $format );
		$image->setImageCompressionQuality( 82 );
		return $image->getImageBlob();
	} catch ( Exception $e ) {
		return null;
	}
}

/**
 * `$original` turned upright, resized and cropped with GD, encoded as `$format`, or null when GD
 * can't read it or it's smaller than the size.
 */
function studio_resize_image_with_gd( string $original, int $width, int $height, string $format ): ?string {
	$source = @imagecreatefromstring( (string) file_get_contents( $original ) );
	if ( ! $source ) {
		return null;
	}
	$source = studio_orient_gd_image( $source, $original );

	$source_width  = imagesx( $source );
	$source_height = imagesy( $source );
	if ( $width > $source_width || $height > $source_height ) {
		return null;
	}
	$scale       = max( $width / $source_width, $height / $source_height );
	$crop_width  = min( $source_width, (int) round( $width / $scale ) );
	$crop_height = min( $source_height, (int) round( $height / $scale ) );

	$image = imagecreatetruecolor( $width, $height );
	imagealphablending( $image, false );
	imagesavealpha( $image, true );
	imagecopyresampled(
		$image,
		$source,
		0,
		0,
		intdiv( $source_width - $crop_width, 2 ),
		intdiv( $source_height - $crop_height, 2 ),
		$width,
		$height,
		$crop_width,
		$crop_height
	);

	ob_start();
	$written = match ( $format ) {
		'png' => @imagepng( $image ),
		'gif' => @imagegif( $image ),
		'webp' => @imagewebp( $image, null, 82 ),
		default => @imagejpeg( $image, null, 82 ),
	};
	$data = (string) ob_get_clean();
	return $written && '' !== $data ? $data : null;
}

/**
 * `$image` turned upright as the EXIF orientation tag of `$original` says. GD ignores the tag, so
 * a phone photo stored sideways would otherwise stay sideways. Orientations are those of the
 * TIFF spec: 2 and 4 are mirrored, 3 is upside down, 5 to 8 are on their side.
 */
function studio_orient_gd_image( GdImage $image, string $original ): GdImage {
	$exif        = function_exists( 'exif_read_data' ) ? @exif_read_data( $original ) : false;
	$orientation = is_array( $exif ) ? (int) ( $exif['Orientation'] ?? 1 ) : 1;

	// `imagerotate()` turns counterclockwise.
	$angle = array(
		3 => 180,
		4 => 180,
		5 => 270,
		6 => 270,
		7 => 90,
		8 => 90,
	)[ $orientation ] ?? 0;
	if ( $angle ) {
		$rotated = imagerotate( $image, $angle, 0 );
		$image   = $rotated ? $rotated : $image;
	}
	if ( in_array( $orientation, array( 2, 4, 5, 7 ), true ) ) {
		imageflip( $image, IMG_FLIP_HORIZONTAL );
	}
	return $image;
}
