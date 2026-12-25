import fs from 'fs';
import os from 'os';
import path from 'path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { exportBlueprint } from '../blueprint-export';
import { DefaultExporter } from '../import-export/export/exporters/default-exporter';
import { runWpCliCommand, type WpCliResponse } from '../run-wp-cli-command';

vi.mock( 'cli/lib/run-wp-cli-command' );

it( 'skips excluded directories during a Blueprint export but keeps files with the same names', async ( {
	onTestFinished,
} ) => {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-blueprint-export-' ) );
	onTestFinished( () => fs.rmSync( root, { recursive: true, force: true } ) );
	const site = {
		id: 'site',
		name: 'Site',
		path: root,
		port: 8888,
		phpVersion: DEFAULT_PHP_VERSION,
	};
	const skipped = [ 'cache/page.html', 'plugins/p/node_modules/lib.js', 'plugins/p/.git/HEAD' ];
	const kept = [ 'plugins/p/cache/page.html', 'plugins/q/node_modules', 'plugins/q/.git' ];
	for ( const name of [ ...skipped, ...kept, 'database/.ht.sqlite' ] ) {
		const file = path.join( root, 'wp-content', name );
		fs.mkdirSync( path.dirname( file ), { recursive: true } );
		fs.writeFileSync( file, '' );
	}
	vi.mocked( runWpCliCommand ).mockResolvedValue( {
		response: {
			exitCode: Promise.resolve( 0 ),
			stdoutText: Promise.resolve( '{"prefix":"wp_","urls":[]}' ),
			stderrText: Promise.resolve( '' ),
		} as WpCliResponse,
		[ Symbol.dispose ]: vi.fn(),
	} );
	using checked = vi.spyOn( DefaultExporter.prototype, 'isExactPathExcluded' );
	using read = vi.spyOn( fs.promises, 'readFile' );
	await exportBlueprint( site, path.join( root, 'export.zip' ) );
	for ( const name of skipped ) {
		expect( checked ).not.toHaveBeenCalledWith( path.join( 'wp-content', name ) );
	}
	for ( const name of kept ) {
		expect( read ).toHaveBeenCalledWith( fs.realpathSync( path.join( root, 'wp-content', name ) ) );
	}
} );
