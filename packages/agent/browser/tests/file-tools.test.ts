import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { prepareEditArguments } from '@studio/agent/browser/edit-text';
import { createFileTools } from '@studio/agent/browser/file-tools';
import { createLiveFileTools } from '@studio/agent/node/runtime/live-file-tools';
import { createFakeHost } from '../../node/tests/fake-host';
import { createDiskLiveSite } from './disk-live-site';

const PIXEL =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const numbered = ( count: number, ending = '\n' ) =>
	Array.from( { length: count }, ( _, index ) => `line ${ index + 1 }` ).join( ending ) + ending;
const FILES: Record< string, string | Buffer > = {
	'theme/style.css': 'a { color: red; }\nb {}\nc {}\n',
	'theme/parts/header.html': '<header></header>\n',
	'theme/pixel.png': Buffer.from( PIXEL, 'base64' ),
	'theme/one-long-line.txt': `${ 'x'.repeat( 60_000 ) }\nsecond\n`,
	'theme/many-lines.txt': numbered( 3000 ),
	'theme/heavy-lines.txt': `${ 'é'.repeat( 40 ) }\n`.repeat( 1500 ),
	'theme/forty.txt': numbered( 40 ),
	'theme/mixed-endings.txt': 'one\r\ntwo\nthree\r\n',
	'theme/crlf-bom.txt': `﻿${ numbered( 8, '\r\n' ) }`,
	'theme/quotes.txt': 'a “quoted” line   \nnext\n',
	'@types/global.d.ts': 'export {};\n',
	'my notes/two words.txt': 'plain space\n',
	'my notes/two\u3000words.txt': 'ideographic space\n',
};

let root: string;
let pristine: string;

beforeEach( async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-file-tools-' ) );
	pristine = `${ root }-pristine`;
	for ( const [ name, content ] of Object.entries( FILES ) ) {
		await mkdir( path.dirname( path.join( pristine, name ) ), { recursive: true } );
		await writeFile( path.join( pristine, name ), content );
	}
} );

afterEach( async () => {
	await rm( root, { recursive: true, force: true } );
	await rm( pristine, { recursive: true, force: true } );
} );

type Tool = {
	execute: ( id: string, args: never ) => Promise< { content: unknown; details?: unknown } >;
	prepareArguments?: ( args: unknown ) => unknown;
};

// What a call gives the agent and the app, and the site's files after it.
async function outcome( tools: Record< string, unknown >, name: string, args: object ) {
	await rm( root, { recursive: true, force: true } );
	await cp( pristine, root, { recursive: true } );
	const tool = tools[ name ] as Tool;
	let result;
	try {
		const { content, details } = await tool.execute(
			'call',
			( tool.prepareArguments?.( args ) ?? args ) as never
		);
		result = { content, details };
	} catch ( error ) {
		result = { error: ( error as Error ).message };
	}
	const files: Record< string, string > = {};
	for ( const entry of await readdir( root, { recursive: true, withFileTypes: true } ) ) {
		if ( entry.isFile() ) {
			const file = path.join( entry.parentPath, entry.name );
			files[ path.relative( root, file ) ] = ( await readFile( file ) ).toString( 'base64' );
		}
	}
	return { ...result, files };
}

const nodeTools = () => createLiveFileTools( createDiskLiveSite( root ) );
const browserTools = () =>
	Object.fromEntries(
		createFileTools( createDiskLiveSite( root ), createFakeHost( root ) ).map( ( tool ) => [
			tool.name,
			tool,
		] )
	);

it.each< [ string, string, object ] >( [
	[ 'reads a file', 'Read', { path: 'theme/style.css' } ],
	[ 'reads part of a file', 'Read', { path: 'theme/style.css', offset: 2, limit: 1 } ],
	[ 'reads a file in a folder that starts with @', 'Read', { path: '@types/global.d.ts' } ],
	[ 'reads a name as written', 'Read', { path: 'my notes/two\u3000words.txt' } ],
	[ 'reads a name under another space', 'Read', { path: 'my notes/two\u00A0words.txt' } ],
	[
		'edits a name under another space',
		'Edit',
		{
			path: 'my\u00A0notes/two words.txt',
			edits: [ { oldText: 'plain', newText: 'ordinary' } ],
		},
	],
	[ 'writes a name as written', 'Write', { path: 'my notes/a\u00A0b.txt', content: 'x' } ],
	[ 'lists a folder under another space', 'Ls', { path: 'my\u00A0notes' } ],
	[
		'finds files in a folder under another space',
		'Glob',
		{ pattern: '*', path: 'my\u00A0notes' },
	],
	[ 'lists a missing folder under other spaces', 'Ls', { path: 'no\u00A0folder' } ],
	[ 'lists a file under another space', 'Ls', { path: 'my\u00A0notes/two words.txt' } ],
	[
		'finds files in a missing folder under other spaces',
		'Glob',
		{ pattern: '*', path: 'no\u00A0folder' },
	],
	[ 'reads past the end of a file', 'Read', { path: 'theme/style.css', offset: 99 } ],
	[ 'reads a file with too many lines', 'Read', { path: 'theme/many-lines.txt', offset: 5 } ],
	[ 'reads a file with too many bytes', 'Read', { path: 'theme/heavy-lines.txt' } ],
	[ 'reads a file whose first line is too long', 'Read', { path: 'theme/one-long-line.txt' } ],
	[ 'reads an image', 'Read', { path: 'theme/pixel.png' } ],
	[ 'reads a missing file', 'Read', { path: 'theme/missing.css' } ],
	[ 'writes a file in a new folder', 'Write', { path: 'new/folder/note.txt', content: 'héllo' } ],
	[
		'edits a file',
		'Edit',
		{ path: 'theme/forty.txt', edits: [ { oldText: 'line 12\n', newText: 'line twelve\n' } ] },
	],
	[
		'makes disjoint edits',
		'Edit',
		{
			path: 'theme/forty.txt',
			edits: [
				{ oldText: 'line 3\n', newText: 'line three\n' },
				{ oldText: 'line 35\n', newText: '' },
			],
		},
	],
	[
		'edits a CRLF file with a BOM',
		'Edit',
		{ path: 'theme/crlf-bom.txt', edits: [ { oldText: 'line 2\nline 3', newText: 'two' } ] },
	],
	[
		'edits a file with mixed line endings',
		'Edit',
		{ path: 'theme/mixed-endings.txt', edits: [ { oldText: 'one', newText: 'ONE\n1' } ] },
	],
	[
		'edits on a fuzzy match of smart quotes and trailing spaces',
		'Edit',
		{
			path: 'theme/quotes.txt',
			edits: [ { oldText: 'a "quoted" line\n', newText: 'a plain line\n' } ],
		},
	],
	[
		'edits with a single top-level edit',
		'Edit',
		{ path: 'theme/style.css', oldText: 'b {}', newText: 'b { }' },
	],
	[
		'edits a missing text',
		'Edit',
		{ path: 'theme/forty.txt', edits: [ { oldText: 'absent', newText: 'x' } ] },
	],
	[
		'edits a duplicated text',
		'Edit',
		{ path: 'theme/forty.txt', edits: [ { oldText: 'line 1', newText: 'x' } ] },
	],
	[
		'makes overlapping edits',
		'Edit',
		{
			path: 'theme/forty.txt',
			edits: [
				{ oldText: 'line 2\nline 3', newText: 'x' },
				{ oldText: 'line 3\nline 4', newText: 'y' },
			],
		},
	],
	[ 'edits with no edits', 'Edit', { path: 'theme/style.css', edits: [] } ],
	[
		'edits a missing file',
		'Edit',
		{ path: 'theme/missing.css', edits: [ { oldText: 'a', newText: 'b' } ] },
	],
	[ 'lists a folder', 'Ls', { path: 'theme' } ],
	[ 'lists part of a folder', 'Ls', { path: 'theme', limit: 2 } ],
	[ 'lists a missing folder', 'Ls', { path: 'missing' } ],
	[ 'lists a file', 'Ls', { path: 'theme/style.css' } ],
	[ 'finds files by name', 'Glob', { pattern: '*.css', path: 'theme' } ],
	[ 'finds files by path', 'Glob', { pattern: '**/*.html' } ],
	[ 'finds some of the files', 'Glob', { pattern: '*.txt', limit: 2 } ],
	[ 'finds no files', 'Glob', { pattern: '*.zip' } ],
	[ 'finds files in a missing folder', 'Glob', { pattern: '*', path: 'missing' } ],
	[ 'searches files', 'Grep', { pattern: 'COLOR', path: 'theme', ignoreCase: true } ],
	[ 'searches files for nothing', 'Grep', { pattern: 'absent', path: 'theme/parts' } ],
] )( '%s as the Node runtime does', async ( _name, tool, args ) => {
	expect( await outcome( browserTools(), tool, args ) ).toEqual(
		await outcome( nodeTools(), tool, args )
	);
} );

it( 'describes its tools to the agent as the Node runtime does', () => {
	const describe = ( tools: Record< string, unknown > ) =>
		Object.fromEntries(
			Object.entries( tools ).map( ( [ name, tool ] ) => {
				const { description, parameters } = tool as { description: string; parameters: unknown };
				return [ name, { description, parameters: JSON.parse( JSON.stringify( parameters ) ) } ];
			} )
		);
	expect( describe( browserTools() ) ).toEqual( describe( nodeTools() ) );
} );

it( 'accepts edits sent as a JSON string or as one edit', () => {
	expect( prepareEditArguments( { path: 'a', edits: '[{"oldText":"x","newText":"y"}]' } ) ).toEqual(
		{ path: 'a', edits: [ { oldText: 'x', newText: 'y' } ] }
	);
	expect( prepareEditArguments( { path: 'a', edits: { oldText: 'x', newText: 'y' } } ) ).toEqual( {
		path: 'a',
		edits: [ { oldText: 'x', newText: 'y' } ],
	} );
} );
