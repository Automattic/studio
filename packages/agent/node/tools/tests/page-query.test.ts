import { existsSync } from 'fs';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryElements } from '@studio/agent/node/tools/page-query';

type Browser = Awaited< ReturnType< typeof chromium.launch > >;

// A real browser lays the page out, wherever Playwright's Chromium is installed.
describe.runIf( existsSync( chromium.executablePath() ) )( 'the page query', () => {
	let browser: Browser;
	beforeAll( async () => {
		browser = await chromium.launch();
	} );
	afterAll( () => browser.close() );

	it( 'describes what the browser shows of each match, and says when none or a bad selector', async () => {
		const page = await browser.newPage( { viewport: { width: 1000, height: 800 } } );
		await page.setContent( `<style>body{margin:0;font:16px/24px Arial}</style>
			<header class="site-header wp-container-core-group-is-layout-1" style="background:#14432f;padding:10px;display:flex;gap:8px">
				<a href="/about/" style="color:#08170f">About</a><a href="/menu/" style="color:#fff">Menu</a>
			</header>
			<section style="background-image:linear-gradient(red,blue)"><h1 style="color:#fff;margin:0">Hero</h1></section>
			<p style="display:none">Hidden</p>
			<input name="email" type="email">` );
		try {
			const lines = await queryElements(
				page,
				[ '.site-header', 'header a', 'h1', 'p', 'input', '.missing', 'a[' ],
				{ html: true }
			);
			expect( lines.join( '\n' ) ).toMatchInlineSnapshot( `
				".site-header: 1 match
				  - header.site-header "About Menu": at x 0 y 0, 1000×44
				    color #000000 on #14432f (1.87:1); font 16px/24px Arial 400
				    display flex, padding 10px, gap 8px
				    <header class="site-header wp-container-core-group-is-layout-1" style="background:#14432f;padding:10px;display:flex;gap:8px"> <a href="/about/" style="color:#08170f">About</a><a href="/menu/" style="color:#fff">Menu</a> </header>
				header a: 2 matches
				  - a "About": at x 10 y 10, 42×24
				    href /about/
				    color #08170f on #14432f (1.64:1); font 16px/24px Arial 400
				    display block
				    <a href="/about/" style="color:#08170f">About</a>
				  - a "Menu": at x 60 y 10, 40×24
				    href /menu/
				    color #ffffff on #14432f (11.21:1); font 16px/24px Arial 400
				    display block
				    <a href="/menu/" style="color:#fff">Menu</a>
				h1: 1 match
				  - h1 "Hero": at x 0 y 44, 1000×24
				    color #ffffff over the background image of section; font 32px/24px Arial 700
				    display block
				    <h1 style="color:#fff;margin:0">Hero</h1>
				p: 1 match
				  - p "Hidden": not shown (display: none)
				    <p style="display:none">Hidden</p>
				input: 1 match
				  - input: at x 0 y 68, 153×21
				    name email, type email
				    color #000000 on #ffffff (21.00:1); font 13.3333px/normal Arial 400
				    display inline-block, padding 1px 2px
				    <input name="email" type="email">
				.missing: no element matches
				a[: not a CSS selector the browser takes"
			` );
		} finally {
			await page.close();
		}
	} );
} );
