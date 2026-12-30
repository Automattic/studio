<?php
/**
 * Loads a site's PHP files from the ZIP that pack-site-files.php made of them.
 *
 * Microsoft Defender scans each file on its first open after a reboot, and the open waits. One
 * ZIP takes one scan instead of thousands. Only the request that checks the site is up uses
 * this: OPcache has the files from then on, and every other request sees the real filesystem.
 */
final class Studio_Packed_Files {
	public $context;

	/** @var array<string, array{0: string, 1: int, 2: int, 3: string}> Name in the ZIP, modified time, size, MD5. */
	private static $files = array();
	private static $zip;

	private $contents;
	private $stat;
	private $position = 0;
	private $handle;

	public static function start( string $index_path ): void {
		$index = json_decode( (string) @file_get_contents( $index_path ), true );
		if ( ! isset( $index['zip'], $index['files'] ) || ! class_exists( 'ZipArchive' ) ) {
			return;
		}
		$zip = new ZipArchive();
		if ( true !== $zip->open( dirname( $index_path ) . '/' . basename( $index['zip'] ), ZipArchive::RDONLY ) ) {
			return;
		}
		self::$zip   = $zip;
		self::$files = $index['files'];
		self::register();
	}

	private static function register(): void {
		stream_wrapper_unregister( 'file' );
		stream_wrapper_register( 'file', self::class );
	}

	/** Runs a filesystem call against the real filesystem, where open_basedir still applies. */
	private static function real( callable $call ) {
		stream_wrapper_restore( 'file' );
		try {
			return $call();
		} finally {
			self::register();
		}
	}

	/** The same, for calls whose failure PHP reports itself: a site's error handler sees no second warning. */
	private static function quietly( callable $call ) {
		set_error_handler( static fn() => true );
		try {
			return self::real( $call );
		} finally {
			restore_error_handler();
		}
	}

	public function stream_open( $path, $mode, $options, &$opened_path ) {
		$use_path = (bool) ( $options & STREAM_USE_PATH );
		$file     = 'rb' === $mode ? ( self::$files[ strtr( $path, '\\', '/' ) ] ?? null ) : null;
		if ( $file ) {
			$stat = self::quietly( static fn() => stat( $path ) );
			if ( $stat && $stat['mtime'] === $file[1] && $stat['size'] === $file[2] ) {
				$contents = self::$zip->getFromName( $file[0] );
				if ( is_string( $contents ) && strlen( $contents ) === $file[2] ) {
					$this->contents = $contents;
					$this->stat     = $stat;
					if ( $use_path ) {
						$opened_path = $path;
					}
					return true;
				}
			}
		}
		$context      = $this->context;
		$this->handle = self::quietly(
			static fn() => $context ? fopen( $path, $mode, $use_path, $context ) : fopen( $path, $mode, $use_path )
		);
		return (bool) $this->handle;
	}

	public function stream_read( $length ) {
		if ( $this->handle ) {
			return fread( $this->handle, $length );
		}
		$chunk           = substr( $this->contents, $this->position, $length );
		$this->position += strlen( $chunk );
		return $chunk;
	}

	public function stream_eof() {
		return $this->handle ? feof( $this->handle ) : $this->position >= strlen( $this->contents );
	}

	public function stream_stat() {
		return $this->handle ? fstat( $this->handle ) : $this->stat;
	}

	public function stream_tell() {
		return $this->handle ? ftell( $this->handle ) : $this->position;
	}

	public function stream_seek( $offset, $whence ) {
		if ( $this->handle ) {
			return 0 === fseek( $this->handle, $offset, $whence );
		}
		$base     = array(
			SEEK_SET => 0,
			SEEK_CUR => $this->position,
			SEEK_END => strlen( $this->contents ),
		)[ $whence ];
		$position = $base + $offset;
		if ( $position < 0 ) {
			return false;
		}
		$this->position = $position;
		return true;
	}

	public function stream_write( $data ) {
		return $this->handle ? fwrite( $this->handle, $data ) : 0;
	}

	public function stream_flush() {
		return $this->handle ? fflush( $this->handle ) : true;
	}

	public function stream_close() {
		if ( $this->handle ) {
			fclose( $this->handle );
		}
	}

	public function stream_lock( $operation ) {
		// PHP asks whether the stream supports locks with an operation of 0.
		return ! $this->handle || ! $operation || flock( $this->handle, $operation );
	}

	public function stream_truncate( $size ) {
		return $this->handle && ftruncate( $this->handle, $size );
	}

	public function stream_set_option( $option, $arg1, $arg2 ) {
		return false;
	}

	public function stream_cast( $cast_as ) {
		return $this->handle ?? false;
	}

	public function stream_metadata( $path, $option, $value ) {
		return self::real(
			static function () use ( $path, $option, $value ) {
				if ( STREAM_META_TOUCH === $option ) {
					return touch( $path, ...$value );
				}
				return STREAM_META_ACCESS === $option && chmod( $path, $value );
			}
		);
	}

	public function url_stat( $path, $flags ) {
		return self::quietly( static fn() => $flags & STREAM_URL_STAT_LINK ? lstat( $path ) : stat( $path ) );
	}

	public function unlink( $path ) {
		return self::real( static fn() => unlink( $path ) );
	}

	public function rename( $from, $to ) {
		return self::real( static fn() => rename( $from, $to ) );
	}

	public function mkdir( $path, $mode, $options ) {
		return self::real( static fn() => mkdir( $path, $mode, (bool) ( $options & STREAM_MKDIR_RECURSIVE ) ) );
	}

	public function rmdir( $path, $options ) {
		return self::real( static fn() => rmdir( $path ) );
	}

	public function dir_opendir( $path, $options ) {
		$this->handle = self::quietly( static fn() => opendir( $path ) );
		return (bool) $this->handle;
	}

	public function dir_readdir() {
		return readdir( $this->handle );
	}

	public function dir_rewinddir() {
		rewinddir( $this->handle );
		return true;
	}

	public function dir_closedir() {
		closedir( $this->handle );
		$this->handle = null;
		return true;
	}
}
