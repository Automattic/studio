/**
 * @vitest-environment node
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { runCommand as listEmails } from '../list';
import { runCommand as showEmail } from '../show';

vi.mock( 'cli/lib/cli-config/sites', async () => ( {
	...( await vi.importActual( 'cli/lib/cli-config/sites' ) ),
	getSiteByFolder: vi.fn(),
} ) );

const OLDER = '20261216-090000-000001-aaaaaa.eml';
const NEWER = '20261217-101500-000002-bbbbbb.eml';

describe( 'CLI: studio email', () => {
	let configDir = '';
	let output: ReturnType< typeof vi.spyOn >;

	function saveEmail( id: string, source: string ) {
		const directory = path.join( configDir, 'email', 'site-1' );
		fs.mkdirSync( directory, { recursive: true } );
		fs.writeFileSync( path.join( directory, id ), source.replace( /\n/g, '\r\n' ) );
	}

	function printed() {
		return output.mock.calls.map( ( call: unknown[] ) => call.join( ' ' ) ).join( '\n' );
	}

	beforeEach( () => {
		configDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-email-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
		vi.mocked( getSiteByFolder ).mockResolvedValue( {
			id: 'site-1',
			name: 'Test Site',
			path: '/path/to/site',
			port: 8080,
			phpVersion: '8.3',
		} );
		output = vi.spyOn( console, 'log' ).mockImplementation( () => {} );
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		fs.rmSync( configDir, { recursive: true, force: true } );
	} );

	function saveTwoEmails() {
		saveEmail(
			OLDER,
			[
				'To: a@example.com',
				'Subject: Password Reset',
				'From: WordPress <wordpress@localhost>',
				'Date: Wed, 16 Dec 2026 09:00:00 +0000',
				'',
				'Reset your password.',
			].join( '\n' )
		);
		saveEmail(
			NEWER,
			[
				'To: a@example.com, Bob <b@example.com>',
				'Subject: Order received',
				'From: Shop <shop@example.com>',
				'Cc: Carol <carol@example.com>',
				'Reply-To: help@example.com',
				'Date: Thu, 17 Dec 2026 10:15:00 +0000',
				'Content-Type: text/plain; charset=UTF-8',
				'',
				'Thanks for your order.',
			].join( '\n' )
		);
	}

	describe( 'list', () => {
		it( 'lists the email as JSON, newest first', async () => {
			saveTwoEmails();

			await listEmails( '/path/to/site', 'json' );

			expect( JSON.parse( printed() ) ).toEqual( [
				{
					id: NEWER,
					subject: 'Order received',
					from: { name: 'Shop', address: 'shop@example.com' },
					to: [
						{ name: '', address: 'a@example.com' },
						{ name: 'Bob', address: 'b@example.com' },
					],
					date: '2026-12-17T10:15:00.000Z',
				},
				{
					id: OLDER,
					subject: 'Password Reset',
					from: { name: 'WordPress', address: 'wordpress@localhost' },
					to: [ { name: '', address: 'a@example.com' } ],
					date: '2026-12-16T09:00:00.000Z',
				},
			] );
		} );

		it( 'shows the subject, the recipients and the ID of each email in the table', async () => {
			saveTwoEmails();

			await listEmails( '/path/to/site', 'table' );

			const table = printed();
			expect( table.indexOf( 'Order received' ) ).toBeLessThan( table.indexOf( 'Password Reset' ) );
			expect( table ).toContain( 'a@example.com, Bob <b@example.com>' );
			expect( table ).toContain( NEWER );
			expect( table ).toContain( OLDER );
		} );

		it( 'says so when the site has sent no email', async () => {
			await listEmails( '/path/to/site', 'table' );
			expect( printed() ).toBe( 'This site has sent no email' );

			output.mockClear();
			await listEmails( '/path/to/site', 'json' );
			expect( JSON.parse( printed() ) ).toEqual( [] );
		} );
	} );

	describe( 'show', () => {
		it( 'shows the newest email when no ID is given', async () => {
			saveTwoEmails();

			await showEmail( '/path/to/site', undefined, 'text' );

			const lines = printed().split( '\n' );
			expect( lines ).toEqual(
				expect.arrayContaining( [
					'Subject: Order received',
					'From: Shop <shop@example.com>',
					'To: a@example.com, Bob <b@example.com>',
					'Cc: Carol <carol@example.com>',
					'Reply-To: help@example.com',
					`ID: ${ NEWER }`,
				] )
			);
			expect( lines.slice( -2 ) ).toEqual( [ '', 'Thanks for your order.' ] );
		} );

		it( 'shows the email with the given ID, without empty headers', async () => {
			saveTwoEmails();

			await showEmail( '/path/to/site', OLDER, 'text' );

			expect( printed() ).toContain( 'Subject: Password Reset' );
			expect( printed() ).toContain( 'Reset your password.' );
			expect( printed() ).not.toMatch( /^(Cc|Reply-To|Attachments):/m );
		} );

		function saveHtmlEmail() {
			saveEmail(
				NEWER,
				[
					'To: a@example.com',
					'Subject: Invoice',
					'Date: Thu, 17 Dec 2026 10:15:00 +0000',
					'MIME-Version: 1.0',
					'Content-Type: multipart/mixed; boundary="b1"',
					'',
					'--b1',
					'Content-Type: text/html; charset=UTF-8',
					'',
					'<p>Your <b>invoice</b></p>',
					'--b1',
					'Content-Type: text/plain; name="note.txt"',
					'Content-Disposition: attachment; filename="note.txt"',
					'Content-Transfer-Encoding: base64',
					'',
					Buffer.from( 'attached bytes' ).toString( 'base64' ),
					'--b1--',
				].join( '\n' )
			);
		}

		it( 'shows the HTML and names the attachments of an email with no text part', async () => {
			saveHtmlEmail();

			await showEmail( '/path/to/site', NEWER, 'text' );

			const lines = printed().split( '\n' );
			expect( lines ).toContain( 'Attachments: note.txt' );
			expect( lines.slice( -2 ) ).toEqual( [ '', '<p>Your <b>invoice</b></p>' ] );
		} );

		it( 'gives the body and the attachments as JSON, without the raw message', async () => {
			saveHtmlEmail();

			await showEmail( '/path/to/site', NEWER, 'json' );

			const email = JSON.parse( printed() );
			expect( email ).toMatchObject( {
				id: NEWER,
				subject: 'Invoice',
				html: '<p>Your <b>invoice</b></p>',
				attachments: [ { filename: 'note.txt', mimeType: 'text/plain', size: 14 } ],
			} );
			expect( email ).not.toHaveProperty( 'source' );
		} );

		it( 'fails with the way to find IDs when no email has the given ID', async () => {
			saveTwoEmails();

			await expect( showEmail( '/path/to/site', 'missing.eml', 'text' ) ).rejects.toThrow(
				'No email with the ID missing.eml. Run `studio email list` to see the IDs.'
			);
		} );

		it( 'fails when the site has sent no email', async () => {
			await expect( showEmail( '/path/to/site', undefined, 'text' ) ).rejects.toThrow(
				'This site has sent no email'
			);
		} );
	} );
} );
