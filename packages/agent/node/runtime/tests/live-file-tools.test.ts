import { describe, expect, it, vi } from 'vitest';
import { createLiveFileTools } from '../live-file-tools';
import type { LiveSiteAccess } from '@studio/providers';

const describeOnPosix = process.platform === 'win32' ? describe.skip : describe;

function fakeLive( files: Record< string, string > ) {
	const live: LiveSiteAccess = {
		path: '/var/www',
		url: 'https://example.com',
		drafts: '/home/deploy/.studio-sync/drafts',
		wpCli: vi.fn(),
		close: vi.fn(),
		files: {
			read: vi.fn( async ( file: string ) => Buffer.from( files[ file ] ?? '' ) ),
			write: vi.fn( async ( file: string, content: string ) => {
				files[ file ] = content;
			} ),
			remove: vi.fn(),
			check: vi.fn( async () => undefined ),
			mkdir: vi.fn( async () => undefined ),
			type: vi.fn( async () => 'file' as const ),
			list: vi.fn( async () => [] ),
			glob: vi.fn( async () => [] ),
			grep: vi.fn( async () => './ignored' ),
		},
	};
	return live;
}

const text = ( result: { content: { type: string; text?: string }[] } ) =>
	result.content.map( ( item ) => item.text ).join( '\n' );

describeOnPosix( 'file tools on a live site', () => {
	it( 'writes and edits on the server, from the site’s folder', async () => {
		const files: Record< string, string > = { '/var/www/style.css': 'body { color: red; }' };
		const live = fakeLive( files );
		const tools = createLiveFileTools( live );

		await tools.Edit.execute( '1', {
			path: 'style.css',
			edits: [ { oldText: 'red', newText: 'blue' } ],
		} );
		await tools.Write.execute( '2', {
			path: '/home/deploy/.studio-sync/drafts/page.html',
			content: '<p>Hi</p>',
		} );

		expect( files ).toEqual( {
			'/var/www/style.css': 'body { color: blue; }',
			'/home/deploy/.studio-sync/drafts/page.html': '<p>Hi</p>',
		} );
	} );

	it( 'searches on the server', async () => {
		const live = fakeLive( {} );
		vi.mocked( live.files.grep ).mockResolvedValue( 'functions.php:2:add_action\n' );

		const result = await createLiveFileTools( live ).Grep.execute( '1', {
			pattern: 'add_action',
			glob: '*.php',
		} );

		expect( text( result ) ).toBe( 'functions.php:2:add_action' );
		expect( live.files.grep ).toHaveBeenCalledWith( {
			pattern: 'add_action',
			glob: '*.php',
			limit: 100,
		} );
	} );
} );
