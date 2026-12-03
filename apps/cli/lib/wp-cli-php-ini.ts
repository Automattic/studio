const E_ALL = 32767;

/**
 * PHP ini policy for WP-CLI invocations.
 *
 * `display_errors=stderr` keeps PHP notices from plugins and themes off stdout, which callers
 * parse (`--format=json`), while leaving them visible. `log_errors=0` stops PHP from writing a
 * second copy to stderr. `memory_limit=-1` keeps the unlimited memory WP-CLI set for itself
 * before 3.0: the php.ini limit is for site requests, and large imports and exports exceed it.
 *
 * Apply this per WP-CLI invocation only: the site server serves HTTP requests, and this
 * policy has no business changing those.
 */
const WP_CLI_PHP_INI_ENTRIES = {
	error_reporting: String( E_ALL ),
	display_errors: 'stderr',
	log_errors: 0,
	memory_limit: -1,
} as const;

export function getWpCliPhpIniArgs(): string[] {
	return Object.entries( WP_CLI_PHP_INI_ENTRIES ).flatMap( ( [ key, value ] ) => [
		'-d',
		`${ key }=${ value }`,
	] );
}
