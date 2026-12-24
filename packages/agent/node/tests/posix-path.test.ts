import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { posixPath } from '@studio/agent/core/posix-path';

describe( 'posixPath', () => {
	it( 'matches the POSIX paths Node makes', () => {
		const joins = [
			[ '/srv/htdocs', 'wp-content/themes', 'style.css' ],
			[ '/srv/htdocs/', '../other', './a//b' ],
			[ 'a', '..', '..', 'b' ],
			[ '', '' ],
			[ '/', '..' ],
		];
		for ( const parts of joins ) {
			expect( posixPath.join( ...parts ) ).toBe( path.posix.join( ...parts ) );
		}
		for ( const parts of [
			[ '/srv/htdocs', 'wp-content/../index.php' ],
			[ '/srv/htdocs', '/tmp/drafts/post.html' ],
			[ '/srv/htdocs', '../../..' ],
		] ) {
			expect( posixPath.resolve( ...parts ) ).toBe( path.posix.resolve( ...parts ) );
		}
		for ( const [ from, to ] of [
			[ '/srv/htdocs', '/srv/htdocs/wp-content/themes' ],
			[ '/srv/htdocs/wp-content', '/srv/other' ],
			[ '/srv', '/srv' ],
		] ) {
			expect( posixPath.relative( from, to ) ).toBe( path.posix.relative( from, to ) );
		}
		for ( const file of [ '/a/b/c.tar.gz', 'c', '/a/b/', '/', '.htaccess', 'a/b.php' ] ) {
			expect( posixPath.dirname( file ) ).toBe( path.posix.dirname( file ) );
			expect( posixPath.basename( file ) ).toBe( path.posix.basename( file ) );
			expect( posixPath.extname( file ) ).toBe( path.posix.extname( file ) );
		}
	} );
} );
