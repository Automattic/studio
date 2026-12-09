import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { SiteChanges, type SiteChangeSource } from '@studio/agent/node/site-changes';
import { createFakeHost } from '@studio/agent/node/tests/fake-host';
import type { HostSite } from '@studio/agent/node/host';

// A fingerprint a test gives a site, which otherwise has its own.
const prints = vi.hoisted( () => new Map< string, string >() );
vi.mock( '@studio/agent/node/site-fingerprint', async ( importOriginal ) => {
	const { siteFingerprint } =
		await importOriginal< typeof import('@studio/agent/node/site-fingerprint') >();
	return {
		siteFingerprint: ( sitePath: string, folders: string[] ) =>
			prints.has( sitePath ) ? prints.get( sitePath ) : siteFingerprint( sitePath, folders ),
	};
} );

const sites = [
	{ path: '/a', name: 'A' },
	{ path: '/b', name: 'B' },
] as HostSite[];

// A source whose every read is a change, which logs when its check starts and
// ends, and ends after `ms`.
function source( name: string, ms: number, log: string[], saves?: boolean ): SiteChangeSource {
	let reads = 0;
	return {
		name,
		saves,
		async read() {
			return { version: String( reads++ ) };
		},
		async check( site ) {
			log.push( `start ${ name } ${ site.path }` );
			await new Promise( ( resolve ) => setTimeout( resolve, ms ) );
			log.push( `end ${ name } ${ site.path }` );
			return { reports: [ { key: name, summary: `${ name } ${ site.path }` } ] };
		},
	};
}

async function settle( sources: ( log: string[] ) => SiteChangeSource[] ) {
	const log: string[] = [];
	const changes = new SiteChanges( createFakeHost(), undefined, async () => sites, sources( log ) );
	await changes.snapshot();
	const { summaries } = await changes.settle();
	return { log, summaries };
}

describe( 'SiteChanges.settle', () => {
	it( 'runs the checks that save one at a time, in order, before the others', async () => {
		const { log } = await settle( ( log ) => [
			source( 'reader', 1, log ),
			source( 'first saver', 20, log, true ),
			source( 'second saver', 1, log, true ),
		] );

		const forA = log.filter( ( line ) => line.endsWith( ' /a' ) );
		expect( forA ).toEqual( [
			'start first saver /a',
			'end first saver /a',
			'start second saver /a',
			'end second saver /a',
			'start reader /a',
			'end reader /a',
		] );
	} );

	it.each( [
		[
			'leave the site as it was',
			false,
			[ 'start reader', 'start saver', 'end reader', 'end saver' ],
		],
		[
			'change the site',
			true,
			[ 'start reader', 'start saver', 'end reader', 'end saver', 'start reader', 'end reader' ],
		],
	] )(
		'checks the sources that only read while those that save run, and again when they %s',
		async ( _name, saves, expected ) => {
			const log: string[] = [];
			const saver = source( 'saver', 20, log, true );
			const check = saver.check;
			saver.check = async ( ...args ) => {
				const checked = await check( ...args );
				if ( saves ) {
					prints.set( '/a', 'saved' );
				}
				return checked;
			};
			const changes = new SiteChanges( createFakeHost(), undefined, async () => [ sites[ 0 ] ], [
				source( 'reader', 1, log ),
				saver,
			] );
			prints.set( '/a', 'before' );
			await changes.snapshot();
			prints.set( '/a', 'changed' );
			const { summaries } = await changes.settle();
			prints.clear();

			expect( log.map( ( line ) => line.replace( / \/a$/, '' ) ) ).toEqual( expected );
			expect( summaries ).toEqual( [ 'reader /a', 'saver /a' ] );
		}
	);

	it( 'runs the checks that do not save, and the sites, together', async () => {
		const { log } = await settle( ( log ) => [
			source( 'slow', 30, log ),
			source( 'fast', 1, log ),
		] );

		// Every check started before the slow ones ended.
		expect( log.slice( 0, 4 ).every( ( line ) => line.startsWith( 'start ' ) ) ).toBe( true );
	} );

	it( 'reports by site and source, in their order, whichever check ends first', async () => {
		const { summaries } = await settle( ( log ) => [
			source( 'slow', 30, log ),
			source( 'saver', 1, log, true ),
			source( 'fast', 1, log ),
		] );

		expect( summaries ).toEqual( [
			'slow /a',
			'saver /a',
			'fast /a',
			'slow /b',
			'saver /b',
			'fast /b',
		] );
	} );

	it( 'reads the sites once for calls the model makes at once', async () => {
		const reads: string[] = [];
		const counted: SiteChangeSource = {
			name: 'counted',
			async read( sitePath ) {
				reads.push( sitePath );
				await new Promise( ( resolve ) => setTimeout( resolve, 5 ) );
				return {};
			},
			async check() {
				return { reports: [] };
			},
		};
		const changes = new SiteChanges( createFakeHost(), undefined, async () => sites, [ counted ] );
		await Promise.all( [ changes.snapshot(), changes.snapshot(), changes.snapshot() ] );
		expect( reads ).toEqual( [ '/a', '/b' ] );
		await changes.snapshot();
		expect( reads ).toHaveLength( 4 );
	} );
} );

describe( 'SiteChanges.begin', () => {
	type Step = ( changes: SiteChanges ) => void;
	const none: Step = () => undefined;
	// What happens as a call's checks end, and after, until the next call begins and reads `reads` times.
	it.each< [ string, Step, Step, number ] >( [
		[ 'reads nothing the snapshot taken as the last checks ended holds', none, none, 0 ],
		[ 'reads again after Studio changed a site since', none, ( changes ) => changes.stale(), 2 ],
		[
			'reads nothing while a call that began after the checks is not settled',
			( changes ) => void changes.begin(),
			none,
			0,
		],
	] )( '%s', async ( _name, asChecksEnd, after, reads ) => {
		let read = 0;
		const counted: SiteChangeSource = {
			name: 'counted',
			async read() {
				read++;
				return {};
			},
			async check() {
				return { reports: [] };
			},
		};
		const changes = new SiteChanges( createFakeHost(), undefined, async () => sites, [ counted ] );
		await changes.begin();
		await changes.settle();
		asChecksEnd( changes );
		changes.afterChecks();
		await new Promise( ( resolve ) => setTimeout( resolve, 5 ) );
		after( changes );
		read = 0;
		await changes.begin();
		expect( read ).toBe( reads );
	} );
} );

describe( 'SiteChanges with calls that overlap', () => {
	it( "reports a running call's change once, whichever call begins or settles meanwhile", async () => {
		let version = 0;
		const versioned: SiteChangeSource = {
			name: 'versioned',
			saves: true,
			async read() {
				return { version: String( version ) };
			},
			async check( site, before, after ) {
				await new Promise( ( resolve ) => setTimeout( resolve, 5 ) );
				return {
					reports:
						before.version === after.version
							? []
							: [ { key: 'v', summary: `${ site.path } ${ before.version }->${ after.version }` } ],
				};
			},
		};
		const changes = new SiteChanges( createFakeHost(), undefined, async () => [ sites[ 0 ] ], [
			versioned,
		] );
		await changes.begin();
		version = 1;
		// A second call begins while the first, which changed the site, is not
		// settled, and a call's checks end meanwhile.
		await changes.begin();
		changes.afterChecks();
		await new Promise( ( resolve ) => setTimeout( resolve, 5 ) );
		const [ first, second ] = await Promise.all( [ changes.settle(), changes.settle() ] );
		expect( [ ...first.summaries, ...second.summaries ] ).toEqual( [ '/a 0->1' ] );
	} );
} );

describe( 'SiteChanges.takeSourceMs', () => {
	it( 'gives the longest read and check of each source since the last take', async () => {
		const changes = new SiteChanges( createFakeHost(), undefined, async () => sites, [
			source( 'slow', 30, [] ),
		] );
		await changes.snapshot();
		await changes.settle();
		const taken = changes.takeSourceMs();
		expect( Object.keys( taken ) ).toEqual( [ 'fingerprint', 'read slow', 'check slow' ] );
		expect( taken[ 'check slow' ] ).toBeGreaterThanOrEqual( 25 );
		expect( changes.takeSourceMs() ).toEqual( {} );
	} );
} );

describe( 'SiteChanges.created', () => {
	it( 'tells each source which sites the session made', async () => {
		const reads: string[] = [];
		const changes = new SiteChanges( createFakeHost(), undefined, async () => sites, [
			{
				name: 'made',
				async read( sitePath, _last, _host, created ) {
					reads.push( `${ sitePath } ${ created }` );
					return {};
				},
				async check() {
					return { reports: [] };
				},
			},
		] );
		changes.created( '/b' );
		await changes.snapshot();
		await changes.settle();
		// The sites are read at once, in no order.
		expect( reads.sort() ).toEqual( [ '/a false', '/a false', '/b true', '/b true' ] );
	} );
} );

describe( 'SiteChanges with a source that boots WordPress', () => {
	it( "reads only the request's sites, as booting WordPress saves to a site", async () => {
		const log: string[] = [];
		const booting = { ...source( 'render', 1, log ), bootsWordPress: true };
		const changes = new SiteChanges(
			createFakeHost(),
			undefined,
			async () => sites,
			[ booting ],
			( sitePath ) => sitePath === '/b'
		);
		await changes.snapshot();
		await changes.settle();
		expect( log ).toEqual( [ 'start render /b', 'end render /b' ] );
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
		const changes = new SiteChanges(
			createFakeHost(),
			undefined,
			async () => [ { path: root, name: 'Site' } as HostSite ],
			[ counted ]
		);
		const settles = async () => {
			log.length = 0;
			await changes.settle();
			await changes.snapshot();
			return log.filter( ( entry ) => ! entry.startsWith( 'end' ) );
		};
		const checked = [ 'read', `start counted ${ root }` ];
		try {
			await changes.snapshot();
			expect( await settles() ).toEqual( [] );
			writeFileSync( path.join( root, 'wp-content', 'style.css' ), 'a {}' );
			expect( await settles() ).toEqual( checked );
			add( 'blogname' );
			expect( await settles() ).toEqual( checked );
			// A cached value WordPress saves as it serves a page.
			add( '_transient_doing_cron' );
			expect( await settles() ).toEqual( [] );
		} finally {
			database.close();
			rmSync( root, { recursive: true, force: true } );
		}
	} );
} );
