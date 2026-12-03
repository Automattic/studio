import { existsSync } from 'fs';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { visitorForms } from '@studio/agent/node/form-submission';

// A real browser reads the forms, wherever Playwright's Chromium is installed.
describe.runIf( existsSync( chromium.executablePath() ) )( 'visitorForms', () => {
	// eval63 stores3 3: a Contact page's form was core's comment form, relabeled.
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
			expect(
				( await visitorForms( page ) ).map( ( { visitor, comment } ) => ( { visitor, comment } ) )
			).toEqual( [
				{ visitor: false, comment: true },
				{ visitor: false, comment: false },
				{ visitor: false, comment: false },
				{ visitor: true, comment: false },
			] );
		} finally {
			await browser.close();
		}
	} );
} );
