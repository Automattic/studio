import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { E2ESession } from '../../apps/studio/e2e/e2e-helpers';

export type SeededSite = {
	id: string;
	name: string;
	path: string;
	port: number;
	phpVersion: string;
};

function seedSites( session: E2ESession, siteCount: number ): SeededSite[] {
	return Array.from( { length: siteCount }, ( _, index ) => {
		const name = `Sample site ${ String( index + 1 ).padStart( 2, '0' ) }`;
		const site = {
			id: randomUUID(),
			name,
			path: path.join( session.homePath, 'Studio', name.toLowerCase().replaceAll( ' ', '-' ) ),
			port: 8881 + index,
			phpVersion: '8.4',
		};
		for ( const directory of [ 'database', 'plugins', 'themes', 'uploads' ] ) {
			fs.mkdirSync( path.join( site.path, 'wp-content', directory ), { recursive: true } );
		}
		return site;
	} );
}

// Chats as Studio Code saves them: one file per chat, one entry per line.
function seedChats( session: E2ESession, sites: SeededSite[], chatsPerSite: number ): string[] {
	const ids: string[] = [];
	const started = new Date( Date.now() - 24 * 60 * 60 * 1000 );
	const directory = path.join(
		session.appDataPath,
		'Studio',
		'sessions',
		String( started.getFullYear() ),
		String( started.getMonth() + 1 ).padStart( 2, '0' ),
		String( started.getDate() ).padStart( 2, '0' )
	);
	fs.mkdirSync( directory, { recursive: true } );
	sites.forEach( ( site, siteIndex ) => {
		for ( let chat = 0; chat < chatsPerSite; chat++ ) {
			const id = randomUUID();
			ids.push( id );
			const at = ( seconds: number ) =>
				new Date(
					started.getTime() + ( siteIndex * chatsPerSite + chat ) * 60_000 + seconds * 1000
				).toISOString();
			const entries = [
				{ type: 'session', version: 3, id, timestamp: at( 0 ), cwd: site.path },
				{
					type: 'custom',
					id: 'a0000001',
					parentId: null,
					timestamp: at( 0 ),
					customType: 'studio.site_selected',
					data: { siteName: site.name, sitePath: site.path, siteId: site.id },
				},
				{
					type: 'custom',
					id: 'a0000002',
					parentId: 'a0000001',
					timestamp: at( 1 ),
					customType: 'studio.user_prompt',
					data: {
						text: `Update the ${ [ 'home', 'about', 'contact' ][ chat % 3 ] } page`,
						source: 'prompt',
						sitePath: site.path,
					},
				},
				{
					type: 'message',
					id: 'a0000003',
					parentId: 'a0000002',
					timestamp: at( 5 ),
					message: {
						role: 'assistant',
						content: [ { type: 'text', text: 'The page is updated.' } ],
						timestamp: Date.parse( at( 5 ) ),
					},
				},
			];
			fs.writeFileSync(
				path.join( directory, `${ at( 0 ).slice( 0, 19 ).replaceAll( ':', '-' ) }-${ id }.jsonl` ),
				entries.map( ( entry ) => JSON.stringify( entry ) ).join( '\n' ) + '\n'
			);
		}
	} );
	return ids;
}

/** Stopped sites with chats, saved before the app starts. The sites go in the launch's app data. */
export function seedWorkspace(
	session: E2ESession,
	{ siteCount, chatsPerSite }: { siteCount: number; chatsPerSite: number }
) {
	const sites = seedSites( session, siteCount );
	const chatIds = seedChats( session, sites, chatsPerSite );
	// Which site owns each chat, for the launch's app data. Without it, no site lists its chats.
	const aiSessionPlacements = Object.fromEntries(
		chatIds.map( ( id, index ) => {
			const site = sites[ Math.floor( index / chatsPerSite ) ];
			return [ id, { kind: 'site', siteId: site.id, siteName: site.name, sitePath: site.path } ];
		} )
	);
	return { sites, chatIds, aiSessionPlacements };
}
