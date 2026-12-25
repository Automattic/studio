import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteContainingFolder } from 'cli/lib/cli-config/sites';

const { sites } = vi.hoisted( () => ( { sites: [] as { path: string }[] } ) );
vi.mock( '@studio/common/lib/config/store', () => ( {
	readConfig: async () => ( { sites } ),
} ) );

describe( 'getSiteContainingFolder', () => {
	let base: string;

	beforeEach( () => {
		base = fs.mkdtempSync( path.join( os.tmpdir(), 'wp-folder-' ) );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		sites.length = 0;
		fs.rmSync( base, { recursive: true, force: true } );
	} );

	it( 'checks each site once while looking up a nested folder', async () => {
		const root = path.join( base, 'site' );
		const folder = path.join( root, 'wp-content', 'plugins', 'demo' );
		fs.mkdirSync( folder, { recursive: true } );
		sites.push( { path: base }, { path: root } );
		const stat = vi.spyOn( fs, 'statSync' );

		const found = await getSiteContainingFolder( folder );

		expect( found ).toBe( sites[ 1 ] );
		expect( stat.mock.calls.filter( ( [ file ] ) => file === base ) ).toHaveLength( 1 );
	} );

	it( 'keeps the first matching site and follows a retargeted alias on the next call', async () => {
		const alias = path.join( base, 'alias' );
		const first = path.join( base, 'first' );
		const second = path.join( base, 'second' );
		for ( const root of [ first, second ] ) {
			fs.mkdirSync( path.join( root, 'wp-content' ), { recursive: true } );
		}
		fs.symlinkSync( first, alias, 'junction' );
		sites.push( { path: alias }, { path: first } );

		await expect( getSiteContainingFolder( path.join( first, 'wp-content' ) ) ).resolves.toBe(
			sites[ 0 ]
		);
		fs.unlinkSync( alias );
		fs.symlinkSync( second, alias, 'junction' );
		await expect( getSiteContainingFolder( path.join( first, 'wp-content' ) ) ).resolves.toBe(
			sites[ 1 ]
		);
	} );

	it( 'keeps the exact site ahead of its parent after a transient stat error', async () => {
		const root = path.join( base, 'child' );
		fs.mkdirSync( root );
		sites.push( { path: base }, { path: root } );
		vi.spyOn( fs, 'statSync' ).mockImplementationOnce( () => {
			throw Object.assign( new Error( 'Permission denied' ), { code: 'EACCES' } );
		} );

		await expect( getSiteContainingFolder( root ) ).resolves.toBe( sites[ 1 ] );
	} );

	it( 'matches a missing path by resolved name without matching an unrelated missing folder', async () => {
		sites.push( { path: path.join( base, 'other' ) }, { path: path.join( base, 'missing' ) } );
		await expect( getSiteContainingFolder( path.join( base, 'missing', 'src' ) ) ).resolves.toBe(
			sites[ 1 ]
		);
		await expect( getSiteContainingFolder( path.join( base, 'unknown' ) ) ).rejects.toThrow(
			'not added'
		);
	} );
} );
