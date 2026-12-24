import { describe, expect, it } from 'vitest';
import { parseDbHost } from 'cli/lib/mysql';

describe( 'parseDbHost', () => {
	it.each( [
		[ '', { host: 'localhost' } ],
		[ 'db.example.test', { host: 'db.example.test' } ],
		[ '127.0.0.1:3307', { host: '127.0.0.1', port: 3307 } ],
		[ 'localhost:/tmp/mysql.sock', { host: 'localhost', socket: '/tmp/mysql.sock' } ],
		[ ':/tmp/mysql.sock', { host: 'localhost', socket: '/tmp/mysql.sock' } ],
		[ '::1', { host: '[::1]' } ],
		[ '[::1]', { host: '[::1]' } ],
		[ '[::1]:3307', { host: '[::1]', port: 3307 } ],
	] )( 'reads %s as WordPress does', ( dbHost, expected ) => {
		expect( parseDbHost( dbHost ) ).toEqual( expected );
	} );
} );
