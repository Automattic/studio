import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import { beforeEach, expect, it, vi } from 'vitest';
import { scanWordPressFiles } from 'cli/lib/native-php/antivirus-scan';
import { runPhpCommand } from 'cli/lib/native-php/php-process';
import { getLoadedFilesListPaths } from 'cli/lib/native-php/site-runtime';
import { commandHandler } from '../_prepare-last-site';

vi.mock( 'cli/lib/native-php/antivirus-scan' );
vi.mock( 'cli/lib/native-php/php-process' );
vi.mock( 'node:os', async ( importOriginal ) => {
	const os = await importOriginal< typeof import('node:os') >();
	return { ...os, default: { ...os, setPriority: vi.fn() } };
} );

async function addSites( autoStart = false ) {
	await updateConfig( ( { sites } ) => {
		sites.length = 0;
		[ 'older', 'latest', 'never-started' ].forEach( ( id, index ) =>
			sites.push( {
				id,
				name: id,
				path: `/sites/${ id }`,
				port: 8881 + index,
				url: `http://localhost:${ 8881 + index }`,
				phpVersion: DEFAULT_PHP_VERSION,
				...( id === 'older' && autoStart ? { autoStart } : {} ),
			} )
		);
	} );
	[ 'older', 'latest' ].forEach( ( id, index ) => {
		const list = getLoadedFilesListPaths( id ).start;
		fs.mkdirSync( path.dirname( list ), { recursive: true } );
		fs.writeFileSync( list, '' );
		fs.utimesSync( list, 1000 + index, 1000 + index );
	} );
}

beforeEach( () => vi.clearAllMocks() );

it( 'prepares the site started last', async () => {
	await addSites();
	await commandHandler();
	expect( scanWordPressFiles ).toHaveBeenCalledOnce();
	expect( vi.mocked( scanWordPressFiles ).mock.calls[ 0 ][ 3 ] ).toBe( 'latest' );
	expect( runPhpCommand ).toHaveBeenCalledOnce();
} );

it( 'stays out of the way when the app starts sites itself', async () => {
	await addSites( true );
	await commandHandler();
	expect( scanWordPressFiles ).not.toHaveBeenCalled();
} );
