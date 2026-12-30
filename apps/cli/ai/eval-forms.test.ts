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
	sendForm,
	storedPlaces,
	visitorFormIndexes,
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
// The page holds core's comment, search and login forms next to a booking form
// with no message field. The booking form has spam traps a visitor can't see,
// fields whose value must be in a format or a range, and a date field that opens
// a picker over the button while it has focus, as Jetpack's does.
describe.runIf( existsSync( chromium.executablePath() ) )( "a visitor's form", () => {
	it( 'is told from core forms, filled as a visitor would, sent, and found where the site stored it', async () => {
		const { root, database } = createSite();
		const server = createServer( ( request, response ) => {
			let body = '';
			request.on( 'data', ( chunk ) => ( body += chunk ) );
			request.on( 'end', () => {
				if ( request.method === 'POST' ) {
					const db = new DatabaseSync( database );
					db.prepare(
						"INSERT INTO wp_posts ( post_type, post_content ) VALUES ( 'booking', ? )"
					).run( body );
					db.close();
					response.end( '<p>Thanks, we will be in touch.</p>' );
					return;
				}
				response.setHeader( 'Content-Type', 'text/html' );
				response.end( `
					<form action="/wp-comments-post.php" method="post" class="comment-form"><input name="author"><textarea name="comment"></textarea><button>Send message</button></form>
					<form role="search" method="get"><input type="search" name="s"><button>Search</button></form>
					<form action="/wp-login.php" method="post"><input name="log"><input type="password" name="pwd"></form>
					<form method="post" action="/book">
						<p style="position:absolute;left:-9999px;height:0;overflow:hidden" aria-hidden="true"><input name="trap-offpage"></p>
						<p style="height:0;overflow:hidden"><input name="trap-clipped"></p>
						<div aria-hidden="true"><input name="trap-aria"></div>
						<div style="overflow:auto;height:80px"><input type="text" name="name" required><select name="artist"><option value="">Pick one</option><option>Kestrel</option></select></div>
						<input type="email" name="email" required>
						<input type="date" name="day" required>
						<input type="text" name="date" class="date jp-contact-form-date" data-format="mm/dd/yy" onfocus="picker.hidden = false" onblur="setTimeout( () => ( picker.hidden = true ), 5 )">
						<input type="number" name="guests" min="2" required>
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
			const indexes = await visitorFormIndexes( page );
			expect( indexes ).toEqual( [ 3 ] );
			const result = await sendForm( page, page.locator( 'form' ).nth( indexes[ 0 ] ), 'm-42' );
			expect( result ).toMatchObject( {
				sent: true,
				afterText: expect.stringContaining( 'Thanks' ),
			} );

			const rows = await markedRows( root, 'm-42' );
			expect( storedPlaces( rows, 0 ) ).toMatchObject( { postTypes: [ 'booking' ] } );
			const db = new DatabaseSync( database );
			const { post_content: body } = db
				.prepare( "SELECT post_content FROM wp_posts WHERE post_type = 'booking'" )
				.get() as { post_content: string };
			db.close();
			const sent = Object.fromEntries( new URLSearchParams( body ) );
			const [ y, m, d ] = sent.day.split( '-' );
			expect( sent ).toEqual( {
				'trap-offpage': '',
				'trap-clipped': '',
				'trap-aria': '',
				name: 'Test Visitor',
				artist: 'Kestrel',
				email: 'm-42@example.com',
				day: expect.stringMatching( /^\d{4}-\d{2}-\d{2}$/ ),
				date: `${ m }/${ d }/${ y }`,
				guests: '2',
			} );
		} finally {
			await browser.close();
			server.close();
		}
	} );
} );
