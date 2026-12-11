import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { SiteChanges, type SiteChangeSource } from '@studio/agent/node/site-changes';
import { createFakeHost } from '@studio/agent/node/tests/fake-host';
import type { HostSite } from '@studio/agent/node/host';

const sites = [
	{ path: '/a', name: 'A' },
	{ path: '/b', name: 'B' },
] as HostSite[];

// A source whose every read is a change, which logs when its check starts and
// ends, and ends after `ms`.
function source( name: string, ms: number, log: string[] ): SiteChangeSource {
	let reads = 0;
	return {
		name,
		async read() {
			return { version: String( reads++ ) };
		},
		async check( site ) {
			log.push( `start ${ name } ${ site.path }` );
			await new Promise( ( resolve ) => setTimeout( resolve, ms ) );
			log.push( `end ${ name } ${ site.path }` );
			return { reports: [ { key: name, problem: `${ name } ${ site.path }` } ] };
		},
	};
}

async function settle( sources: ( log: string[] ) => SiteChangeSource[] ) {
	const log: string[] = [];
	const changes = new SiteChanges( createFakeHost(), sources( log ) );
	const before = await changes.snapshot( sites );
	const notes = await changes.settle( before, 'chat' );
	return { log, notes };
}

describe( 'SiteChanges.settle', () => {
	it( 'runs the checks, and the sites, together', async () => {
		const { log } = await settle( ( log ) => [
			source( 'slow', 30, log ),
			source( 'fast', 1, log ),
		] );

		// Every check started before the slow ones ended.
		expect( log.slice( 0, 4 ).every( ( line ) => line.startsWith( 'start ' ) ) ).toBe( true );
	} );

	it( 'reports by site and source, in their order, whichever check ends first', async () => {
		const { notes } = await settle( ( log ) => [
			source( 'slow', 30, log ),
			source( 'fast', 1, log ),
		] );

		expect( notes ).toEqual( [ 'slow /a', 'fast /a', 'slow /b', 'fast /b' ] );
	} );
} );

describe( 'SiteChanges on a site left as it was', () => {
	it( 'reads and checks nothing until a file or a row WordPress keeps changes', async () => {
		const root = mkdtempSync( path.join( os.tmpdir(), 'site-changes-' ) );
		const file = path.join( root, 'wp-content', 'database', '.ht.sqlite' );
		mkdirSync( path.dirname( file ), { recursive: true } );
		const { DatabaseSync } = await import( 'node:sqlite' );
		const database = new DatabaseSync( file );
		database.exec( 'CREATE TABLE wp_options ( option_id INTEGER PRIMARY KEY, option_name TEXT )' );
		const add = ( name: string ) =>
			database.prepare( 'INSERT INTO wp_options ( option_name ) VALUES ( ? )' ).run( name );
		const log: string[] = [];
		const counted = source( 'counted', 0, log );
		const read = counted.read.bind( counted );
		counted.read = async ( ...args ) => {
			log.push( 'read' );
			return read( ...args );
		};
		const changes = new SiteChanges( createFakeHost(), [ counted ] );
		const sites = [ { path: root, name: 'Site' } as HostSite ];
		const settles = async ( mutate?: () => void ) => {
			const before = await changes.snapshot( sites );
			log.length = 0;
			mutate?.();
			await changes.settle( before, 'chat' );
			return log.filter( ( entry ) => ! entry.startsWith( 'end' ) );
		};
		const checked = [ 'read', `start counted ${ root }` ];
		try {
			expect( await settles() ).toEqual( [] );
			expect(
				await settles( () => writeFileSync( path.join( root, 'wp-content', 'style.css' ), 'a {}' ) )
			).toEqual( checked );
			expect( await settles( () => add( 'blogname' ) ) ).toEqual( checked );
			// A cached value WordPress saves as it serves a page.
			expect( await settles( () => add( '_transient_doing_cron' ) ) ).toEqual( [] );
		} finally {
			database.close();
			rmSync( root, { recursive: true, force: true } );
		}
	} );
} );
