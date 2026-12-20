import { openLiveSite } from '@studio/common/sites/remote-sites';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { commandHandler } from '../wp';
import type { LiveSiteAccess } from '@studio/providers';

vi.mock( '@studio/common/sites/remote-sites' );
vi.mock( '@studio/providers/services', () => ( {
	getProviderServices: ( id: string ) => ( { id } ),
} ) );
vi.mock( 'cli/lib/run-wp-cli-command' );

const live = {
	wpCli: vi.fn( async ( _args: string[], io ) => {
		await io!.stdout!.getWriter().write( new TextEncoder().encode( 'http://acme.test\n' ) );
		return { exitCode: 3, stdout: '', stderr: 'Warning: slow\n' };
	} ),
	close: vi.fn(),
} as unknown as LiveSiteAccess;

beforeEach( () => {
	vi.mocked( openLiveSite ).mockResolvedValue( live );
	vi.spyOn( process.stdout, 'write' ).mockImplementation( ( _chunk, done ) => {
		( done as unknown as () => void )();
		return true;
	} );
	vi.spyOn( process.stderr, 'write' ).mockReturnValue( true );
} );

afterEach( () => {
	process.exitCode = undefined;
} );

it( 'runs the command on the site --remote-site names, with its output and exit code', async () => {
	vi.spyOn( process, 'argv', 'get' ).mockReturnValue( [
		'node',
		'main.mjs',
		'wp',
		'--remote-site',
		'ssh:deploy@example.com:/var/www',
		'option',
		'get',
		'home',
	] );
	await commandHandler( { path: '/sites/local', _: [], $0: 'studio' } );

	expect( openLiveSite ).toHaveBeenCalledWith( { id: 'ssh' }, 'deploy@example.com:/var/www', {
		onProblem: expect.any( Function ),
	} );
	expect( live.wpCli ).toHaveBeenCalledWith( [ 'option', 'get', 'home' ], expect.anything() );
	expect( process.stdout.write ).toHaveBeenCalledWith(
		new TextEncoder().encode( 'http://acme.test\n' ),
		expect.any( Function )
	);
	expect( process.stderr.write ).toHaveBeenCalledWith( 'Warning: slow\n' );
	expect( process.exitCode ).toBe( 3 );
	expect( live.close ).toHaveBeenCalled();
	expect( runWpCliCommand ).not.toHaveBeenCalled();
} );
