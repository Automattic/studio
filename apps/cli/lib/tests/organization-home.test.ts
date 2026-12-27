import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { expect, it } from 'vitest';
import { readBotFiles } from '../organization-home';

it( 'reads a bot’s latest memory, leaving out empty and missing files', async () => {
	const root = await fs.mkdtemp( path.join( os.tmpdir(), 'organization-home-' ) );
	const file = ( filename: string ) => ( {
		filename,
		layer: 'agent',
		path: path.join( root, filename ),
	} );
	const bot = {
		id: 'ledger',
		name: 'Ledger',
		files: [ file( 'MEMORY.md' ), file( 'SOUL.md' ), file( 'GONE.md' ) ],
	};
	try {
		await fs.writeFile( path.join( root, 'SOUL.md' ), '\n' );
		await fs.writeFile( path.join( root, 'MEMORY.md' ), 'Blue Heron pays on the 9th.' );
		await readBotFiles( bot );
		await fs.writeFile( path.join( root, 'MEMORY.md' ), 'Grey Seal pays on the 21st.' );
		expect( await readBotFiles( bot ) ).toEqual( {
			name: 'Ledger',
			isStudio: false,
			files: [ { filename: 'MEMORY.md', layer: 'agent', content: 'Grey Seal pays on the 21st.' } ],
		} );
	} finally {
		await fs.rm( root, { recursive: true, force: true } );
	}
} );
