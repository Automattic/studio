import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { globMatcher, normalize, relative, resolve } from '../posix';

const FILES = [
	'a',
	'index.php',
	'wp-config.php',
	'readme.txt',
	'.htaccess',
	'.git/config',
	'node_modules/x.js',
	'wp-content/themes/acme/style.css',
	'wp-content/themes/acme/theme.json',
	'wp-content/themes/acme/functions.php',
	'wp-content/themes/acme/templates/index.html',
	'wp-content/themes/acme/parts/header.html',
	'wp-content/themes/acme/node_modules/x/index.js',
	'wp-content/themes/acme/.git/config',
	'wp-content/themes/acme/.git/.keep',
	'wp-content/plugins/acme/acme.php',
	'wp-content/plugins/acme/src/block.json',
	'wp-content/plugins/acme/src/.cache/block.json',
	'wp-content/uploads/2026/01/hero image.webp',
	'wp-content/uploads/2026/01/é [1] (a+b) $x.{png}',
];

const PATTERNS = [
	'*',
	'?',
	'**',
	'*.php',
	'wp-*.php',
	'readme.???',
	'.*',
	'**/.*',
	'**/*.json',
	'**/*.php',
	'**/index.*',
	'wp-content/**',
	'wp-content/themes/**/*.html',
	'wp-content/themes/*/style.css',
	'wp-content/themes/**/acme/**/*.css',
	'**/templates/*',
	'**/node_modules/**',
	'**/.git/**',
	'*.{php,html}',
	'**/*.{json,css}',
	'wp-content/{themes,plugins}/*/{acme,functions,src/*}.{php,json}',
	'*.{txt}',
	'**/*.{png}',
	'**/[a-h]*.php',
	'**/[!a-h]*.php',
	'**/hero?image.webp',
	'**/é [[]1] (a+b) $x.*',
	'wp-content\\themes\\**',
	'./index.php',
];

describe( 'a server’s paths', () => {
	it( 'match a glob as they do in Node', () => {
		const differences = PATTERNS.flatMap( ( pattern ) => {
			const matches = globMatcher( pattern );
			return FILES.filter(
				( file ) => matches( file ) !== path.posix.matchesGlob( file, pattern )
			).map( ( file ) => `${ pattern } on ${ file }` );
		} );
		expect( differences ).toEqual( [] );
		expect( FILES.filter( globMatcher( '**/*.{json,css}' ) ) ).toHaveLength( 3 );
		expect( globMatcher( '*.css' )( 'STYLE.CSS' ) ).toBe( false );
	} );

	it( 'resolve as they do in Node', () => {
		for ( const file of [
			'/var/www',
			'/var/www/',
			'/var//www/./a/../b',
			'/../a',
			'/',
			'',
			'a/../',
		] ) {
			expect( normalize( file ) ).toBe( path.posix.normalize( file ) );
		}
		for ( const [ from, to ] of [
			[ '/var/www', '/var/www/wp-content/a.php' ],
			[ '/var/www/', '/var/www' ],
			[ '/var/www', '/var/elsewhere.php' ],
			[ '/var/www', '/var/www/../www/./index.php' ],
			[ '/', '/a' ],
		] ) {
			expect( relative( from, to ) ).toBe( path.posix.relative( from, to ) );
			expect( resolve( from, to ) ).toBe( path.posix.resolve( from, to ) );
		}
		expect( resolve( '/var/www', '../a/', 'b.php' ) ).toBe( '/var/a/b.php' );
	} );
} );
