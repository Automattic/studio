import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSiteBot } from '../site-bots';

let root: string;
let memory: string;
const wpCli = vi.fn();

beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'site-bots-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
	memory = path.join( root, 'MEMORY.md' );
	await fs.writeFile( memory, 'Blue Heron pays on the 9th.' );
	await fs.mkdir( path.join( root, 'site/wp-content/plugins/data-machine' ), { recursive: true } );
	wpCli.mockReset().mockImplementation( async ( _site, [ , code ] ) => {
		const marker = /<[a-z-]+>/.exec( code )?.[ 0 ];
		const bots = [
			{
				id: 'ledger',
				name: 'Ledger',
				files: [ { filename: 'MEMORY.md', layer: 'agent', path: memory } ],
			},
		];
		// Plugins print around the answer.
		return { stdout: `Notice\n${ marker }${ JSON.stringify( bots ) }${ marker }\n`, stderr: '' };
	} );
} );

afterEach( async () => {
	vi.unstubAllEnvs();
	await fs.rm( root, { recursive: true, force: true } );
} );

const read = ( botId: string ) =>
	readSiteBot(
		{
			sites: {
				resolve: async () => ( { id: 'one', name: 'Shop', path: path.join( root, 'site' ) } ),
				wpCli,
			},
		} as unknown as Parameters< typeof readSiteBot >[ 0 ],
		root,
		botId
	);

it( 'reads a bot’s latest memory without its site’s WordPress once it has been listed', async () => {
	expect( ( await read( 'ledger' ) ).files[ 0 ].content ).toBe( 'Blue Heron pays on the 9th.' );
	await fs.writeFile( memory, 'Grey Seal pays on the 21st.' );
	wpCli.mockRejectedValue( new Error( 'WordPress is broken' ) );
	expect( await read( 'ledger' ) ).toMatchObject( {
		name: 'Ledger',
		files: [ { content: 'Grey Seal pays on the 21st.' } ],
	} );
} );

it( 'says when the site has no such bot', async () => {
	await expect( read( 'nope' ) ).rejects.toThrow( 'Shop has no bot named "nope".' );
} );
