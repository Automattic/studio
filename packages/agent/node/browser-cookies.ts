import type { BrowserCookie } from '@studio/agent/protocol/browser-cookies';
import type { BrowserContext, Page } from 'playwright';

export type CookieChanges = { set: BrowserCookie[]; removed: BrowserCookie[] };

// The cookies of the browser the app shows sites in, which the agent's
// browser shares.
export interface BrowserCookieJar {
	get(): Promise< BrowserCookie[] >;
	update( changes: CookieChanges ): void;
}

// One per process, like the shared browser. `cookies` is the jar's, asked for
// once, plus what the agent's pages changed since.
let jar: BrowserCookieJar | undefined;
let cookies: Promise< BrowserCookie[] > | undefined;

export function setBrowserCookieJar( next: BrowserCookieJar | undefined ): void {
	jar = next;
	cookies = undefined;
}

const keyOf = ( cookie: BrowserCookie ) => `${ cookie.name }\n${ cookie.domain }\n${ cookie.path }`;

export function diffCookies( before: BrowserCookie[], after: BrowserCookie[] ): CookieChanges {
	const previous = new Map( before.map( ( cookie ) => [ keyOf( cookie ), cookie ] ) );
	const set = after.filter( ( cookie ) => {
		const old = previous.get( keyOf( cookie ) );
		previous.delete( keyOf( cookie ) );
		return old?.value !== cookie.value || old.expires !== cookie.expires;
	} );
	return { set, removed: [ ...previous.values() ] };
}

/**
 * Gives a browser context the cookies of the app's browser, and sends back the
 * ones its pages change, so a sign-in on either side holds on both. Does
 * nothing when no app shares its cookies.
 */
export async function shareBrowserCookies( target: BrowserContext | Page ): Promise< void > {
	const current = jar;
	if ( ! current ) {
		return;
	}
	const context = 'addCookies' in target ? target : target.context();
	cookies ??= current.get().catch( () => [] );
	const given = await cookies;
	// One cookie Chromium refuses fails the whole batch, so fall back to one at a time.
	await context
		.addCookies( given )
		.catch( () =>
			Promise.all( given.map( ( cookie ) => context.addCookies( [ cookie ] ).catch( () => {} ) ) )
		);
	// Read back, as Chromium stores them, so the first load doesn't send them all back.
	let known = await context.cookies().catch( () => given );
	const watch = ( page: Page ) =>
		page.on( 'load', async () => {
			const now = await context.cookies().catch( () => known );
			const changes = diffCookies( known, now );
			known = now;
			cookies = Promise.resolve( now );
			if ( changes.set.length || changes.removed.length ) {
				current.update( changes );
			}
		} );
	context.pages().forEach( watch );
	context.on( 'page', watch );
}
