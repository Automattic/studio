import fs from 'fs/promises';
import {
	listSiteBots,
	readRecordedSiteBots,
	type SiteBotRecord,
} from '@studio/common/sites/site-bots';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { SiteBot } from '@studio/agent/core/system-prompt';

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
	const recorded = find( await readRecordedSiteBots( site.id ) );
	const bot = recorded && ( await readBotFiles( recorded ) );
	// A bot without its own files moved or was deleted since the site last listed it.
	if ( bot?.files.some( ( { layer } ) => layer === 'agent' ) ) {
		return bot;
	}
	const listed = find(
		await listSiteBots( site, async ( code ) => {
			const { stdout, stderr } = await host.sites.wpCli( site, [ 'eval', code ] );
			return stdout || stderr;
		} )
	);
	if ( ! listed ) {
		throw new Error( `${ site.name } has no bot named "${ botId }".` );
	}
	return readBotFiles( listed );
}
