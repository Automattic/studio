import { existsSync } from 'fs';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sidewaysScroll } from '@studio/agent/core/sideways-scroll';

describe.runIf( existsSync( chromium.executablePath() ) )( 'sidewaysScroll', () => {
	let browser: Browser;
	beforeAll( async () => {
		browser = await chromium.launch();
	} );
	afterAll( () => browser.close() );

	const wide = '<p class="row" style="width: 100%; padding-left: 56px">Free delivery</p>';

	it.each( [
		[
			'names what sticks out',
			`<main>${ wide }</main>`,
			'The page scrolls 56px sideways at 390px wide. Past the edge: p.row "Free delivery" (56px past).',
		],
		[ 'is silent on a page that fits', '<main><p>Free delivery</p></main>', undefined ],
		[
			'is silent on a row that scrolls by itself',
			`<div style="overflow-x: auto">${ wide }</div>`,
			undefined,
		],
		[
			'is silent when the page clips it',
			`<style>body { overflow-x: hidden }</style>${ wide }`,
			undefined,
		],
	] )( '%s', async ( _name, html, expected ) => {
		const page = await browser.newPage( { viewport: { width: 390, height: 844 } } );
		await page.setContent( `<!doctype html><style>body { margin: 0 }</style>${ html }` );
		expect( await sidewaysScroll( page ) ).toBe( expected );
		await page.close();
	} );
} );
