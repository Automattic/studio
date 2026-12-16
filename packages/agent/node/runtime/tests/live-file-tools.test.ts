import { posix } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLiveFileTools } from '../live-file-tools';
import type { LiveSiteAccess } from '@studio/providers';

const ROOT = '/var/www/html';
const DRAFTS = '/home/deploy/.studio-sync/drafts';

// A server that knows only its own paths, and keeps the ones it is asked for.
function fakeLive( files: Record< string, string > ) {
	const asked: string[] = [];
	const ask = ( operation: string, file: string ) => {
		asked.push( `${ operation } ${ file }` );
		return file;
	};
	const under = ( folder: string ) =>
		Object.keys( files )
			.filter( ( name ) => name.startsWith( `${ folder }/` ) )
			.map( ( name ) => name.slice( folder.length + 1 ) );
	const live: LiveSiteAccess = {
		path: ROOT,
		url: 'https://example.com',
		drafts: DRAFTS,
		wpCli: vi.fn(),
		close: vi.fn(),
		files: {
			read: async ( file ) => Buffer.from( files[ ask( 'read', file ) ] ?? '' ),
			write: async ( file, content ) => {
				files[ ask( 'write', file ) ] = Buffer.from( content ).toString();
			},
			check: async ( file ) => {
				if ( ! ( ask( 'check', file ) in files ) ) {
					throw new Error( `ENOENT: no such file or directory, access '${ file }'` );
				}
			},
			mkdir: async ( folder ) => void ask( 'mkdir', folder ),
			type: async ( file ) => {
				if ( ask( 'type', file ) in files ) {
					return 'file';
				}
				return under( file ).length ? 'directory' : undefined;
			},
			list: async ( folder ) => [
				...new Set( under( ask( 'list', folder ) ).map( ( name ) => name.split( '/' )[ 0 ] ) ),
			],
			glob: async ( pattern, folder ) =>
				under( ask( 'glob', folder ) ).filter( ( name ) =>
					posix.matchesGlob( posix.basename( name ), pattern )
				),
			grep: vi.fn( async () => '' ),
		},
	};
	return { live, files, asked };
}

const SITE = () => ( {
	[ `${ ROOT }/style.css` ]: 'body { color: red; }',
	[ `${ ROOT }/wp-content/themes/mine/style.css` ]: 'a {}',
	[ `${ ROOT }/wp-content/themes/mine/parts/header.html` ]: '<header></header>',
} );

async function call( live: LiveSiteAccess, tool: string, args: object ) {
	try {
		const result = await createLiveFileTools( live )[ tool ].execute( 'call', args );
		return result.content.map( ( item ) => ( 'text' in item ? item.text : '' ) ).join( '\n' );
	} catch ( error ) {
		return ( error as Error ).message;
	}
}

describe( 'file tools on a live site', () => {
	it.each< [ string, string, object, string[], string ] >( [
		[
			'reads a file',
			'Read',
			{ path: 'style.css' },
			[ `check ${ ROOT }/style.css`, `read ${ ROOT }/style.css` ],
			'body { color: red; }',
		],
		[
			'reads a file by its path on the server',
			'Read',
			{ path: `${ ROOT }/wp-content/themes/mine/style.css` },
			[
				`check ${ ROOT }/wp-content/themes/mine/style.css`,
				`read ${ ROOT }/wp-content/themes/mine/style.css`,
			],
			'a {}',
		],
		[
			'reads a missing file',
			'Read',
			{ path: 'missing.css' },
			[ `check ${ ROOT }/missing.css` ],
			`ENOENT: no such file or directory, access '${ ROOT }/missing.css'`,
		],
		[
			'writes a file in a new folder',
			'Write',
			{ path: 'wp-content/new/note.txt', content: 'Hi' },
			[ `mkdir ${ ROOT }/wp-content/new`, `write ${ ROOT }/wp-content/new/note.txt` ],
			'Successfully wrote to wp-content/new/note.txt',
		],
		[
			'writes a draft',
			'Write',
			{ path: `${ DRAFTS }/page.html`, content: '<p>Hi</p>' },
			[ `mkdir ${ DRAFTS }`, `write ${ DRAFTS }/page.html` ],
			`Successfully wrote to ${ DRAFTS }/page.html`,
		],
		[
			'edits a file',
			'Edit',
			{ path: 'style.css', edits: [ { oldText: 'red', newText: 'blue' } ] },
			[ `check ${ ROOT }/style.css`, `read ${ ROOT }/style.css`, `write ${ ROOT }/style.css` ],
			'Successfully replaced 1 block(s) in style.css.',
		],
		[
			'lists the site’s folder',
			'Ls',
			{},
			[
				`type ${ ROOT }`,
				`type ${ ROOT }`,
				`list ${ ROOT }`,
				`type ${ ROOT }/style.css`,
				`type ${ ROOT }/wp-content`,
			],
			'style.css\nwp-content/',
		],
		[
			'lists a folder',
			'Ls',
			{ path: 'wp-content/themes/mine' },
			[
				`type ${ ROOT }/wp-content/themes/mine`,
				`type ${ ROOT }/wp-content/themes/mine`,
				`list ${ ROOT }/wp-content/themes/mine`,
				`type ${ ROOT }/wp-content/themes/mine/parts`,
				`type ${ ROOT }/wp-content/themes/mine/style.css`,
			],
			'parts/\nstyle.css',
		],
		[
			'lists a missing folder',
			'Ls',
			{ path: 'missing' },
			[ `type ${ ROOT }/missing` ],
			`Path not found: ${ ROOT }/missing`,
		],
		[
			'lists a file',
			'Ls',
			{ path: 'style.css' },
			[ `type ${ ROOT }/style.css` ],
			`Not a directory: ${ ROOT }/style.css`,
		],
		[
			'finds files',
			'Glob',
			{ pattern: '*.css' },
			[ `type ${ ROOT }`, `glob ${ ROOT }` ],
			'style.css\nwp-content/themes/mine/style.css',
		],
		[
			'finds files in a folder',
			'Glob',
			{ pattern: '*.html', path: 'wp-content/themes' },
			[ `type ${ ROOT }/wp-content/themes`, `glob ${ ROOT }/wp-content/themes` ],
			'mine/parts/header.html',
		],
		[
			'finds files in a missing folder',
			'Glob',
			{ pattern: '*', path: 'missing' },
			[ `type ${ ROOT }/missing` ],
			`Path not found: ${ ROOT }/missing`,
		],
	] )( '%s with the server’s paths', async ( _name, tool, args, asked, shown ) => {
		const site = fakeLive( SITE() );

		expect( { shown: await call( site.live, tool, args ), asked: site.asked } ).toEqual( {
			shown,
			asked,
		} );
	} );

	it( 'writes and edits on the server, from the site’s folder', async () => {
		const { live, files } = fakeLive( { [ `${ ROOT }/style.css` ]: 'body { color: red; }' } );

		await call( live, 'Edit', {
			path: 'style.css',
			edits: [ { oldText: 'red', newText: 'blue' } ],
		} );
		await call( live, 'Write', { path: `${ DRAFTS }/page.html`, content: '<p>Hi</p>' } );

		expect( files ).toEqual( {
			[ `${ ROOT }/style.css` ]: 'body { color: blue; }',
			[ `${ DRAFTS }/page.html` ]: '<p>Hi</p>',
		} );
	} );

	it( 'searches on the server', async () => {
		const { live } = fakeLive( {} );
		vi.mocked( live.files.grep ).mockResolvedValue( 'functions.php:2:add_action\n' );

		const shown = await call( live, 'Grep', { pattern: 'add_action', glob: '*.php' } );

		expect( shown ).toBe( 'functions.php:2:add_action' );
		expect( live.files.grep ).toHaveBeenCalledWith( {
			pattern: 'add_action',
			glob: '*.php',
			limit: 100,
		} );
	} );
} );
