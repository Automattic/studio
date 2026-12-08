import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { afterEach, describe, expect, it } from 'vitest';
import {
	markedEmails,
	markedRows,
	seenFields,
	sendForm,
	storedPlaces,
	visitorFormIndexes,
	visitorValue,
} from 'cli/ai/eval-forms';

const roots: string[] = [];
afterEach( () => {
	for ( const root of roots.splice( 0 ) ) rmSync( root, { recursive: true, force: true } );
} );

// A Studio site's folder holding its SQLite database, with the table prefix
// wp-config.php sets.
function createSite( prefix = 'wp_' ): { root: string; database: string } {
	const root = mkdtempSync( path.join( os.tmpdir(), 'eval-forms-' ) );
	roots.push( root );
	mkdirSync( path.join( root, 'wp-content/database' ), { recursive: true } );
	writeFileSync( path.join( root, 'wp-config.php' ), `<?php\n$table_prefix = '${ prefix }';\n` );
	const database = path.join( root, 'wp-content/database/.ht.sqlite' );
	const db = new DatabaseSync( database );
	db.exec(
		`CREATE TABLE ${ prefix }posts ( ID INTEGER PRIMARY KEY, post_type TEXT, post_content TEXT )`
	);
	db.exec(
		`CREATE TABLE ${ prefix }postmeta ( meta_id INTEGER PRIMARY KEY, post_id INTEGER, meta_key TEXT, meta_value TEXT )`
	);
	db.exec( `CREATE TABLE ${ prefix }options ( option_name TEXT, option_value TEXT )` );
	db.exec( 'CREATE TABLE other_posts ( post_type TEXT, post_content TEXT )' );
	db.close();
	return { root, database };
}

describe( 'where the site stored a marker', () => {
	it( "finds the rows of the site's own tables holding it, by post type, meta key and option", async () => {
		const { root, database } = createSite( 'shop_' );
		const db = new DatabaseSync( database );
		db.exec(
			"INSERT INTO shop_posts ( post_type, post_content ) VALUES ( 'feedback', 'Hi, m-1 here' ), ( 'page', 'nothing' )"
		);
		db.exec(
			"INSERT INTO shop_postmeta ( post_id, meta_key, meta_value ) VALUES ( 1, '_field_message', 'm-1' )"
		);
		db.exec( "INSERT INTO shop_options ( option_name, option_value ) VALUES ( 'inbox', 'a:m-1' )" );
		// Another prefix's table is not the site's.
		db.exec( "INSERT INTO other_posts VALUES ( 'stray', 'm-1' )" );
		db.close();

		const rows = await markedRows( root, 'm-1' );
		expect( storedPlaces( rows, 0 ) ).toEqual( {
			postTypes: [ 'feedback' ],
			metaKeys: [ '_field_message' ],
			optionNames: [ 'inbox' ],
			tables: [ 'shop_posts', 'shop_postmeta', 'shop_options' ],
			emails: 0,
		} );
		expect( await markedRows( root, 'm-2' ) ).toEqual( [] );
	} );

	it( 'finds nothing on a site without a database', async () => {
		const root = mkdtempSync( path.join( os.tmpdir(), 'eval-forms-' ) );
		roots.push( root );
		expect( await markedRows( root, 'm-1' ) ).toEqual( [] );
	} );

	it( 'finds the emails holding it, across a quoted-printable soft break', async () => {
		const directory = mkdtempSync( path.join( os.tmpdir(), 'eval-forms-email-' ) );
		roots.push( directory );
		writeFileSync(
			path.join( directory, 'a.eml' ),
			'Subject: Hi\r\n\r\nMessage: studio-eval-=\r\nmessage-1'
		);
		writeFileSync( path.join( directory, 'b.eml' ), 'Subject: Other\r\n\r\nNothing' );
		writeFileSync( path.join( directory, 'c.txt' ), 'studio-eval-message-1' );
		expect( await markedEmails( directory, 'studio-eval-message-1' ) ).toEqual( [
			path.join( directory, 'a.eml' ),
		] );
		expect( await markedEmails( path.join( directory, 'missing' ), 'x' ) ).toEqual( [] );
	} );
} );

// A real browser reads and sends the forms, wherever Playwright's Chromium is installed.
describe.runIf( existsSync( chromium.executablePath() ) )( "a visitor's forms", () => {
	it( "tells a visitor's form from core's comment, search and login forms", async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.setContent( `
				<form action="/wp-comments-post.php" method="post" class="comment-form"><input name="author"><textarea name="comment"></textarea><button>Send message</button></form>
				<form role="search" method="get"><input type="search" name="s"></form>
				<form action="/wp-login.php" method="post"><input name="log"><input type="password" name="pwd"></form>
				<form method="post"><input name="your-name"><input type="email" name="email"><textarea name="message"></textarea><button>Send</button></form>
			` );
			expect( await visitorFormIndexes( page ) ).toEqual( [ 3 ] );
		} finally {
			await browser.close();
		}
	} );

	it( 'types what each field asks for: a date in its format, a number within its range', async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.setContent( `<form>
				<input type="text" name="name" required>
				<input type="date" name="date" required>
				<input type="text" name="jp-iso" class="date jp-contact-form-date" data-format="yy-mm-dd">
				<input type="text" name="jp-us" class="date jp-contact-form-date" data-format="mm/dd/yy">
				<input type="number" name="guests" min="2" required>
				<input type="number" name="tiny" max="0">
				<input type="search" name="s">
			</form>` );
			const values: Record< string, string | undefined > = {};
			for ( const field of await page.locator( 'input' ).all() ) {
				const value = await visitorValue( field );
				values[ ( await field.getAttribute( 'name' ) ) as string ] = value;
				if ( value !== undefined ) await field.fill( value );
			}
			expect( values.name ).toBe( 'Test Visitor' );
			expect( values.date ).toMatch( /^\d{4}-\d{2}-\d{2}$/ );
			expect( values[ 'jp-iso' ] ).toBe( values.date );
			const [ y, m, d ] = ( values.date as string ).split( '-' );
			expect( values[ 'jp-us' ] ).toBe( `${ m }/${ d }/${ y }` );
			expect( values.guests ).toBe( '2' );
			expect( values.tiny ).toBe( '0' );
			expect( values.s ).toBeUndefined();
			expect(
				await page.locator( 'form' ).evaluate( ( f: HTMLFormElement ) => f.checkValidity() )
			).toBe( true );
		} finally {
			await browser.close();
		}
	} );

	it( 'fills only the fields a visitor sees, not a spam trap hidden from them', async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.setContent( `<form>
				<p style="position:absolute;left:-9999px;height:0;overflow:hidden" aria-hidden="true"><input name="trap-offpage"></p>
				<p style="height:0;overflow:hidden"><input name="trap-clipped"></p>
				<div aria-hidden="true"><input name="trap-aria"></div>
				<div style="overflow:auto;height:80px"><input name="name"><select name="artist"><option>Kestrel</option></select></div>
				<textarea name="idea"></textarea>
			</form>` );
			const names = async ( selector: string ) =>
				Promise.all(
					( await seenFields( page.locator( 'form' ), selector ) ).map( ( field ) =>
						field.getAttribute( 'name' )
					)
				);
			expect( [
				...( await names( 'input:visible' ) ),
				...( await names( 'select:visible' ) ),
			] ).toEqual( [ 'name', 'artist' ] );
		} finally {
			await browser.close();
		}
	} );

	// A booking form takes a name, an email and a date as text, and no message.
	// Its date field opens a picker over the button while it has focus, as
	// Jetpack's does, until a visitor moves on.
	it( 'sends a form with no textarea, marking its email field, and finds what the site stored', async () => {
		const { root, database } = createSite();
		const server = createServer( ( request, response ) => {
			let body = '';
			request.on( 'data', ( chunk ) => ( body += chunk ) );
			request.on( 'end', () => {
				if ( request.method === 'POST' ) {
					const db = new DatabaseSync( database );
					db.prepare(
						"INSERT INTO wp_posts ( post_type, post_content ) VALUES ( 'booking', ? )"
					).run( decodeURIComponent( body.replace( /\+/g, ' ' ) ) );
					db.close();
					response.end( '<p>Thanks, we will be in touch.</p>' );
					return;
				}
				response.setHeader( 'Content-Type', 'text/html' );
				response.end( `<form role="search" method="get"><input type="search" name="s"><button>Search</button></form>
					<form method="post" action="/book">
						<input type="text" name="name">
						<input type="email" name="email">
						<input type="text" name="date" onfocus="picker.hidden = false" onblur="setTimeout( () => ( picker.hidden = true ), 5 )">
						<button type="submit">Book</button>
					</form>
					<div id="picker" hidden style="position:fixed;inset:0"></div>` );
			} );
		} );
		await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
		const { port } = server.address() as { port: number };
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			await page.goto( `http://127.0.0.1:${ port }/book/` );
			const [ index ] = await visitorFormIndexes( page );
			expect( index ).toBe( 1 );
			const result = await sendForm( page, page.locator( 'form' ).nth( index ), 'm-42' );
			expect( result ).toMatchObject( {
				sent: true,
				afterText: expect.stringContaining( 'Thanks' ),
			} );
			expect( storedPlaces( await markedRows( root, 'm-42' ), 0 ) ).toMatchObject( {
				postTypes: [ 'booking' ],
			} );
		} finally {
			await browser.close();
			server.close();
		}
	} );
} );
