import fs from 'fs';
import os from 'os';
import path from 'path';
import { confirm } from '@inquirer/prompts';
import { updateConfig } from '@studio/common/lib/config/store';
import yargs from 'yargs';
import { listCheckpoints, saveCheckpoint } from 'cli/lib/checkpoints';
import { registerCommand as registerDeleteCommand } from '../delete';
import { registerCommand as registerRestoreCommand } from '../restore';

vi.mock( '@inquirer/prompts' );
// No daemon runs in unit tests; the site counts as stopped.
vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/wordpress-server-manager' );

describe( 'studio checkpoint restore and delete in a terminal', () => {
	let root: string;
	let site: { id: string; name: string; path: string };
	const isTTY = process.stdin.isTTY;

	const run = ( register: typeof registerDeleteCommand, args: string[] ) =>
		register( yargs( [] ).option( 'path', { type: 'string', default: site.path } ) )
			.exitProcess( false )
			.parseAsync( args );
	const theme = () => path.join( site.path, 'wp-content/themes/theme/style.css' );

	beforeEach( async () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'checkpoint-confirm-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
		site = { id: 'site-id', name: 'Site', path: path.join( root, 'site' ) };
		fs.mkdirSync( path.dirname( theme() ), { recursive: true } );
		fs.writeFileSync( theme(), 'body {}' );
		await updateConfig( ( { sites } ) => {
			sites.push( { ...site, port: 8881, phpVersion: '8.3' } );
		} );
		process.stdin.isTTY = true;
	} );

	afterEach( () => {
		process.stdin.isTTY = isTTY;
		vi.unstubAllEnvs();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it.each( [
		[ 'keeps', false ],
		[ 'deletes', true ],
	] )( 'delete %s the checkpoint when the user answers %s', async ( _, confirmed ) => {
		const { id } = await saveCheckpoint( site, { kind: 'manual' } );
		vi.mocked( confirm ).mockResolvedValue( confirmed );

		await run( registerDeleteCommand, [ 'delete', id ] );

		expect( confirm ).toHaveBeenCalled();
		expect( await listCheckpoints( site.id ) ).toHaveLength( confirmed ? 0 : 1 );
	} );

	it.each( [
		[ 'leaves', false ],
		[ 'restores', true ],
	] )( 'restore %s the site when the user answers %s', async ( _, confirmed ) => {
		const { id } = await saveCheckpoint( site, { kind: 'manual' } );
		fs.writeFileSync( theme(), 'body { color: red; }' );
		vi.mocked( confirm ).mockResolvedValue( confirmed );

		await run( registerRestoreCommand, [ 'restore', id ] );

		expect( confirm ).toHaveBeenCalled();
		expect( fs.readFileSync( theme(), 'utf8' ) ).toBe(
			confirmed ? 'body {}' : 'body { color: red; }'
		);
	} );
} );
