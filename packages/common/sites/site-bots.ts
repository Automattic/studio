import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getSiteBotsPath } from '@studio/common/lib/well-known-paths';
import { z } from 'zod';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

// A local site's bots live in its WordPress: who each one is and what it remembers are Markdown
// files WordPress keeps. WordPress says which bots there are and where their files are; Studio
// keeps that answer and reads the files itself, so a bot answers when its site can't run.

const siteBotsSchema = z.array(
	z.object( {
		id: z.string(),
		name: z.string(),
		icon: z.string().optional(),
		files: z.array( z.object( { filename: z.string(), layer: z.string(), path: z.string() } ) ),
	} )
);

export type SiteBotRecord = z.infer< typeof siteBotsSchema >[ number ];

interface BotSite {
	id: string;
	path: string;
}

// Printed around the answer, which plugins may print notices before.
const MARKER = '<studio-site-bots>';

const LIST_BOTS = `
$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
wp_set_current_user( (int) ( $admins[0] ?? 0 ) );
$run = static function ( $name, $input ) {
	$ability = function_exists( 'wp_get_ability' ) && wp_has_ability( $name ) ? wp_get_ability( $name ) : null;
	$result  = $ability ? $ability->execute( $input ) : array();
	if ( is_wp_error( $result ) ) {
		WP_CLI::error( $result->get_error_message() );
	}
	return $result;
};
// The avatar as a data: URL, read from the uploads folder when it's there: the site may not be running.
$icon = static function ( $url ) {
	$uploads = wp_get_upload_dir();
	if ( str_starts_with( $url, $uploads['baseurl'] . '/' ) ) {
		$file  = $uploads['basedir'] . substr( $url, strlen( $uploads['baseurl'] ) );
		$type  = (string) wp_check_filetype( $file )['type'];
		$image = is_file( $file ) ? file_get_contents( $file ) : '';
	} else {
		$response = wp_safe_remote_get( $url, array( 'timeout' => 5 ) );
		$type     = 200 === wp_remote_retrieve_response_code( $response ) ? (string) wp_remote_retrieve_header( $response, 'content-type' ) : '';
		$image    = wp_remote_retrieve_body( $response );
	}
	return str_starts_with( $type, 'image/' ) && $image && strlen( $image ) <= 256 * KB_IN_BYTES ? "data:$type;base64," . base64_encode( $image ) : '';
};
$bots = array();
foreach ( $run( 'datamachine/list-agents', array() )['agents'] ?? array() as $agent ) {
	$files  = $run( 'datamachine/list-injectable-memory-files', array( 'agent_id' => $agent['agent_id'], 'user_id' => get_current_user_id() ) );
	$bots[] = array( 'id' => $agent['agent_slug'], 'name' => $agent['agent_name'], 'icon' => $icon( $files['agent']['icon_url'] ?? '' ), 'files' => $files['files'] ?? array() );
}
echo '${ MARKER }' . wp_json_encode( $bots ) . '${ MARKER }';
`;

/** The site's bots as its WordPress last listed them. */
export async function readRecordedSiteBots(
	siteId: string
): Promise< SiteBotRecord[] | undefined > {
	try {
		return siteBotsSchema.parse(
			JSON.parse( await fs.readFile( getSiteBotsPath( siteId ), 'utf8' ) )
		);
	} catch {
		return undefined;
	}
}

/**
 * The site's bots as its WordPress lists them, or as it last did when it can't run. `runPhp`
 * runs code in the site's WordPress and resolves to what it printed.
 */
export async function listSiteBots(
	site: BotSite,
	runPhp: ( code: string ) => Promise< string >
): Promise< SiteBotRecord[] > {
	if ( ! existsSync( path.join( site.path, 'wp-content', 'plugins', 'data-machine' ) ) ) {
		return [];
	}
	try {
		const output = await runPhp( LIST_BOTS );
		const answer = output.split( MARKER )[ 1 ];
		if ( answer === undefined ) {
			throw new Error( `WordPress did not list its bots: ${ output.trim() }` );
		}
		const bots = siteBotsSchema.parse( JSON.parse( answer ) );
		const recordPath = getSiteBotsPath( site.id );
		await fs.mkdir( path.dirname( recordPath ), { recursive: true } );
		await fs.writeFile( recordPath, JSON.stringify( bots, null, '\t' ) );
		return bots;
	} catch ( error ) {
		const recorded = await readRecordedSiteBots( site.id );
		if ( ! recorded ) {
			throw error;
		}
		return recorded;
	}
}

/** The bots a message in the site's chats can mention, for the apps. None unless multiplayer is on. */
export async function getSiteBotChoices(
	execute: ExecuteCliCommand,
	site: BotSite
): Promise< { id: string; name: string; icon?: string }[] > {
	if ( ! isMultiplayerEnabled() ) {
		return [];
	}
	const bots = await listSiteBots(
		site,
		( code ) =>
			new Promise( ( resolve, reject ) => {
				const [ emitter ] = execute( [ 'wp', '--path', site.path, 'eval', code ], {
					output: 'capture',
				} );
				emitter.on( 'success', ( { result } ) => resolve( result.stdout ) );
				emitter.on( 'failure', ( { error } ) => reject( error ) );
				emitter.on( 'error', ( { error } ) => reject( error ) );
			} )
	);
	return bots.map( ( { id, name, icon } ) => ( { id, name, icon } ) );
}
