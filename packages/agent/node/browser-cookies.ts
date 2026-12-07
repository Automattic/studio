import type { BrowserCookie } from '@studio/agent/protocol/browser-cookies';
import type { BrowserContext, Page } from 'playwright';

// The cookies of the browser the app shows sites in, which the agent's
// browser shares.
export interface BrowserCookieJar {
	get(): Promise< BrowserCookie[] >;
	update( changes: { set: BrowserCookie[]; removed: BrowserCookie[] } ): void;
}

let jar: BrowserCookieJar | undefined;

// The shared browser is one per process, so the jar is too.
export function setBrowserCookieJar( next: BrowserCookieJar | undefined ): void {
	jar = next;
}

const keyOf = ( cookie: BrowserCookie ) => `${ cookie.name }\n${ cookie.domain }\n${ cookie.path }`;

const sameCookie = ( a: BrowserCookie, b: BrowserCookie ) =>
	a.value === b.value &&
	a.expires === b.expires &&
	a.httpOnly === b.httpOnly &&
	a.secure === b.secure &&
	a.sameSite === b.sameSite;

export function diffCookies(
	before: BrowserCookie[],
	after: BrowserCookie[]
): { set: BrowserCookie[]; removed: BrowserCookie[] } {
	const previous = new Map( before.map( ( cookie ) => [ keyOf( cookie ), cookie ] ) );
	const set: BrowserCookie[] = [];
	for ( const cookie of after ) {
		const old = previous.get( keyOf( cookie ) );
		previous.delete( keyOf( cookie ) );
		if ( ! old || ! sameCookie( old, cookie ) ) {
			set.push( cookie );
		}
	}
	return { set, removed: [ ...previous.values() ] };
}

const toBrowserCookie = ( {
	name,
	value,
	domain,
	path,
	expires,
	httpOnly,
	secure,
	sameSite,
}: BrowserCookie ): BrowserCookie => ( {
	name,
	value,
	domain,
	path,
	expires,
	httpOnly,
	secure,
	sameSite,
} );

async function readCookies( context: BrowserContext ): Promise< BrowserCookie[] | null > {
	try {
		return ( await context.cookies() ).map( toBrowserCookie );
	} catch {
		return null;
	}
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
	const cookies = await current.get().catch( () => [] );
	if ( cookies.length ) {
		// One cookie Chromium refuses fails the whole batch, so fall back to one at a time.
		await context.addCookies( cookies ).catch( async () => {
			for ( const cookie of cookies ) {
				await context.addCookies( [ cookie ] ).catch( () => {} );
			}
		} );
	}
	let known = ( await readCookies( context ) ) ?? cookies;
	const sync = async () => {
		const now = await readCookies( context );
		if ( ! now ) {
			return;
		}
		const changes = diffCookies( known, now );
		known = now;
		if ( changes.set.length || changes.removed.length ) {
			current.update( changes );
		}
	};
	const watch = ( page: Page ) => {
		page.on( 'load', () => void sync() );
	};
	context.pages().forEach( watch );
	context.on( 'page', watch );
}
