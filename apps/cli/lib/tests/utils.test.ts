import os from 'node:os';
import { getPrettyPath } from 'cli/lib/utils';

describe( 'getPrettyPath', () => {
	afterEach( () => {
		vi.restoreAllMocks();
	} );

	it( 'should replace current working directory with a dot on Posix', () => {
		vi.spyOn( process, 'cwd' ).mockReturnValue( '/Users/george/Studio' );
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		vi.spyOn( os, 'homedir' ).mockReturnValue( '/Users/george' );

		expect( getPrettyPath( '/Users/george/Studio/my-site/index.php' ) ).toBe(
			'./my-site/index.php'
		);
	} );

	it( 'should not replace current working directory with a dot if at root', () => {
		vi.spyOn( process, 'cwd' ).mockReturnValue( '/' );
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		vi.spyOn( os, 'homedir' ).mockReturnValue( '/Users/george' );

		expect( getPrettyPath( '/Users/jenny/Studio/my-site/index.php' ) ).toBe(
			'/Users/jenny/Studio/my-site/index.php'
		);
	} );

	it( 'should replace current working directory with a dot on Windows', () => {
		vi.spyOn( process, 'cwd' ).mockReturnValue( 'C:\\Users\\george\\Studio' );
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
		vi.spyOn( os, 'homedir' ).mockReturnValue( 'C:\\Users\\george' );

		expect( getPrettyPath( 'C:\\Users\\george\\Studio\\index.php' ) ).toBe( '.\\index.php' );
	} );

	it( 'should replace home directory prefix with tilde on Posix', () => {
		vi.spyOn( process, 'cwd' ).mockReturnValue( '/etc' );
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		vi.spyOn( os, 'homedir' ).mockReturnValue( '/Users/george' );

		expect( getPrettyPath( '/Users/george/Studio/my-site/index.php' ) ).toBe(
			'~/Studio/my-site/index.php'
		);
	} );

	it( 'should not replace home directory prefix with tilde on Windows', () => {
		vi.spyOn( process, 'cwd' ).mockReturnValue( 'C:\\Windows' );
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
		vi.spyOn( os, 'homedir' ).mockReturnValue( 'C:\\Users\\george' );

		expect( getPrettyPath( 'C:\\Users\\george\\Studio\\index.php' ) ).toBe(
			'C:\\Users\\george\\Studio\\index.php'
		);
	} );
} );
