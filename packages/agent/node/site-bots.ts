import fs from 'fs/promises';
import path from 'path';
import { getSiteBotsPath } from '@studio/common/lib/well-known-paths';
import { z } from 'zod';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { SiteBot } from '@studio/agent/core/system-prompt';

// A site's bots live in its WordPress: who each one is and what it remembers are Markdown files
// WordPress keeps. WordPress says which bots there are and where their files are; Studio keeps that
// answer and reads the files itself on every turn, so a bot answers when its site can't run.

const siteBotsSchema = z.array(
	z.object( {
		id: z.string(),
		name: z.string(),
		files: z.array( z.object( { filename: z.string(), layer: z.string(), path: z.string() } ) ),
	} )
);

export type SiteBotRecord = z.infer< typeof siteBotsSchema >[ number ];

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
$bots = array();
foreach ( $run( 'datamachine/list-agents', array() )['agents'] ?? array() as $agent ) {
	$files  = $run( 'datamachine/list-injectable-memory-files', array( 'agent_id' => $agent['agent_id'], 'user_id' => get_current_user_id() ) );
	$bots[] = array( 'id' => $agent['agent_slug'], 'name' => $agent['agent_name'], 'files' => $files['files'] ?? array() );
}
echo '${ MARKER }' . wp_json_encode( $bots ) . '${ MARKER }';
`;

async function readRecord( siteId: string ): Promise< SiteBotRecord[] | undefined > {
	try {
		return siteBotsSchema.parse(
			JSON.parse( await fs.readFile( getSiteBotsPath( siteId ), 'utf8' ) )
		);
	} catch {
		return undefined;
	}
}

/** The site's bots as its WordPress lists them, or as it last did when it can't run. */
export async function listSiteBots(
	host: Pick< StudioAgentHost, 'sites' >,
	sitePath: string
): Promise< SiteBotRecord[] > {
	const site = await host.sites.resolve( sitePath );
	try {
		const { stdout, stderr } = await host.sites.wpCli( site, [ 'eval', LIST_BOTS ] );
		const answer = stdout.split( MARKER )[ 1 ];
		if ( answer === undefined ) {
			throw new Error( stderr.trim() || 'WordPress did not list its bots.' );
		}
		const bots = siteBotsSchema.parse( JSON.parse( answer ) );
		const recordPath = getSiteBotsPath( site.id );
		await fs.mkdir( path.dirname( recordPath ), { recursive: true } );
		await fs.writeFile( recordPath, JSON.stringify( bots, null, '\t' ) );
		return bots;
	} catch ( error ) {
		const recorded = await readRecord( site.id );
		if ( ! recorded ) {
			throw error;
		}
		return recorded;
	}
}

async function readBotFiles( bot: SiteBotRecord ): Promise< SiteBot > {
	const files = await Promise.all(
		bot.files.map( async ( file ) => ( {
			...file,
			content: await fs.readFile( file.path, 'utf8' ).catch( () => undefined ),
		} ) )
	);
	return {
		name: bot.name,
		files: files.flatMap( ( { content, ...file } ) =>
			content?.trim() ? [ { ...file, content: content.trim() } ] : []
		),
	};
}

/** One of the site's bots, with its files as they are now. */
export async function readSiteBot(
	host: Pick< StudioAgentHost, 'sites' >,
	sitePath: string,
	botId: string
): Promise< SiteBot > {
	const site = await host.sites.resolve( sitePath );
	const find = ( bots?: SiteBotRecord[] ) => bots?.find( ( { id } ) => id === botId );
	const recorded = find( await readRecord( site.id ) );
	const bot = recorded && ( await readBotFiles( recorded ) );
	// A bot without its own files moved or was deleted since the site last listed it.
	if ( bot?.files.some( ( { layer } ) => layer === 'agent' ) ) {
		return bot;
	}
	const listed = find( await listSiteBots( host, sitePath ) );
	if ( ! listed ) {
		throw new Error( `${ site.name } has no bot named "${ botId }".` );
	}
	return readBotFiles( listed );
}
