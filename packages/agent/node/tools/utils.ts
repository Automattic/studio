import { formatRemoteSite } from '@studio/providers';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';
import type { AnyStudioAgentTool } from '@studio/agent/node/tools/define-tool';

/**
 * PHP that makes the site's first administrator the current user, so what runs
 * after it saves and checks capabilities as an administrator in wp-admin does.
 */
export const AS_ADMINISTRATOR = `wp_set_current_user( (int) ( get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID', 'orderby' => 'ID' ) )[0] ?? 0 ) );`;

/** The local site a call names, by the tool's site argument; undefined when it names none. */
export async function siteOfCall(
	host: StudioAgentHost,
	tool: object,
	args: unknown
): Promise< HostSite | undefined > {
	const { siteParam = 'nameOrPath' } = tool as Pick< AnyStudioAgentTool, 'siteParam' >;
	const named = ( args as Record< string, unknown > | undefined )?.[ siteParam ];
	return typeof named === 'string'
		? host.sites.resolve( named ).catch( () => undefined )
		: undefined;
}

// A remote site as a person knows it: its name and address when the local site is connected
// to it, else what the caller named.
export async function describeRemoteSite(
	host: StudioAgentHost,
	site: HostSite,
	remoteSite: string
): Promise< string > {
	const connected = await host.sync.connectedSites( site ).catch( () => [] );
	const match = connected.find(
		( { provider, site: remote } ) =>
			formatRemoteSite( provider, remote.id ) === remoteSite ||
			remote.url === remoteSite ||
			String( remote.id ) === remoteSite
	)?.site;
	return match ? `${ match.name } (${ match.url })` : remoteSite;
}

// A result as JSON text and as the same data, for a tool with an `outputSchema`.
export function dataResult( data: Record< string, unknown >, space?: number ) {
	return { ...textResult( JSON.stringify( data, null, space ) ), structuredContent: data };
}

/**
 * Keeps WordPress from spawning cron as Studio's PHP loads it: _wp_cron(),
 * on every load (wp-includes/cron.php), stores the doing_cron lock and asks
 * wp-cron.php to run the site's due events, so each look at a site would write
 * to it and run its scheduled work. WP-CLI adds the hook before WordPress
 * loads (WP_CLI::add_wp_hook()), where wp_get_ready_cron_jobs() finds none.
 */
export async function runWpCli(
	host: StudioAgentHost,
	site: HostSite,
	args: string[]
): Promise< string > {
	const { exitCode, stdout, stderr } = await host.sites.wpCli( site, args );
	if ( exitCode !== 0 ) {
		const detail = ( stderr || stdout ).trim();
		throw new Error( `WP-CLI exited with code ${ exitCode }${ detail ? `: ${ detail }` : '' }` );
	}
	return stdout;
}

export const WITHOUT_CRON = `--exec=WP_CLI::add_wp_hook( 'pre_get_ready_cron_jobs', function () { return array(); } );`;

/** Runs PHP with `wp eval`; `data`, when given, reaches the PHP as the array $data. WordPress spawns no cron for it. */
export async function wpEval(
	host: StudioAgentHost,
	site: HostSite,
	php: string,
	data?: unknown
): Promise< string > {
	const input =
		data === undefined
			? ''
			: `$data = json_decode( base64_decode( '${ Buffer.from( JSON.stringify( data ) ).toString(
					'base64'
			  ) }' ), true );\n`;
	return runWpCli( host, site, [ WITHOUT_CRON, 'eval', input + php ] );
}

/**
 * PHP that reads the site, in a database transaction it rolls back: WordPress
 * saves to the site as it is read, as core/navigation creates a wp_navigation
 * post when it has none to show (WP_Navigation_Fallback::get_fallback() in
 * wp-includes/class-wp-navigation-fallback.php), wp_salt() stores a nonce key
 * the first time one is asked for (wp-includes/pluggable.php), and Studio's
 * look at a site leaves it as it was.
 */
export function rolledBack( php: string ): string {
	return `$GLOBALS['wpdb']->query( 'START TRANSACTION' );
try {
${ php }
} finally {
	$GLOBALS['wpdb']->query( 'ROLLBACK' );
}`;
}

/** Runs PHP with `wp eval` to read the site, leaving it as it was (rolledBack()). */
export async function wpRead(
	host: StudioAgentHost,
	site: HostSite,
	php: string,
	data?: unknown
): Promise< string > {
	return wpEval( host, site, rolledBack( php ), data );
}

/** wpRead(), returning the JSON object the PHP echoes last. */
export async function wpReadJson< T >(
	host: StudioAgentHost,
	site: HostSite,
	php: string,
	data?: unknown
): Promise< T > {
	const output = await wpRead( host, site, php, data );
	return JSON.parse( output.slice( output.indexOf( '{' ) ) ) as T;
}

/**
 * Runs PHP with `wp eval` and returns the JSON object it echoes last, past any
 * output WordPress prints before it. `data`, when given, reaches the PHP as
 * the array $data.
 */
export async function wpEvalJson< T >(
	host: StudioAgentHost,
	site: HostSite,
	php: string,
	data?: unknown
): Promise< T > {
	const output = await wpEval( host, site, php, data );
	return JSON.parse( output.slice( output.indexOf( '{' ) ) ) as T;
}

/** The JSON WordPress printed after `marker`, on its line. */
export function printedJson< T >( output: string, marker: string ): T {
	const at = output.indexOf( marker );
	if ( at === -1 ) {
		throw new Error( `WordPress printed no ${ marker } line: ${ output.slice( 0, 500 ) }` );
	}
	return JSON.parse( output.slice( at + marker.length ).split( '\n' )[ 0 ] ) as T;
}

/** What `run` returns; when it throws, an error of its message after `prefix`. */
export async function failsAs< T >( prefix: string, run: () => Promise< T > ): Promise< T > {
	try {
		return await run();
	} catch ( error ) {
		throw new Error( `${ prefix }: ${ error instanceof Error ? error.message : String( error ) }` );
	}
}

/** A name as a slug: lowercase ASCII letters and digits, dash-separated. */
export function slugify( name: string ): string {
	return name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-|-$/g, '' );
}

export function textResult( text: string ) {
	return {
		content: [ { type: 'text' as const, text } ],
	};
}

export async function withTimeout< T >(
	promise: Promise< T >,
	ms: number,
	label: string
): Promise< T > {
	let timer: ReturnType< typeof setTimeout > | undefined;
	try {
		return await Promise.race( [
			promise,
			new Promise< never >( ( _, reject ) => {
				timer = setTimeout(
					() => reject( new Error( `${ label } timed out after ${ ms / 1000 }s` ) ),
					ms
				);
			} ),
		] );
	} finally {
		clearTimeout( timer );
	}
}
