import { session, type Cookie, type CookiesSetDetails } from 'electron';
import type { BrowserCookie } from '@studio/agent/protocol/browser-cookies';

// The partition of the site-preview `<webview>` in `apps/ui`.
const SITE_PREVIEW_PARTITION = 'persist:site-preview';

const SAME_SITE_TO_BROWSER = {
	lax: 'Lax',
	strict: 'Strict',
	no_restriction: 'None',
} as const;

const SAME_SITE_TO_ELECTRON = {
	Lax: 'lax',
	Strict: 'strict',
	None: 'no_restriction',
} as const;

const previewCookies = () => session.fromPartition( SITE_PREVIEW_PARTITION ).cookies;

export function toBrowserCookie( cookie: Cookie ): BrowserCookie | null {
	if ( ! cookie.domain ) {
		return null;
	}
	const sameSite = cookie.sameSite === 'unspecified' ? undefined : cookie.sameSite;
	return {
		name: cookie.name,
		value: cookie.value,
		// Electron gives a host-only cookie's domain without a leading dot, as Playwright expects.
		domain: cookie.domain,
		path: cookie.path ?? '/',
		expires: cookie.session || ! cookie.expirationDate ? -1 : cookie.expirationDate,
		httpOnly: !! cookie.httpOnly,
		secure: !! cookie.secure,
		...( sameSite ? { sameSite: SAME_SITE_TO_BROWSER[ sameSite ] } : {} ),
	};
}

const cookieUrl = ( cookie: BrowserCookie ) =>
	`${ cookie.secure ? 'https' : 'http' }://${ cookie.domain.replace( /^\./, '' ) }${ cookie.path }`;

export function toElectronCookie( cookie: BrowserCookie ): CookiesSetDetails {
	return {
		url: cookieUrl( cookie ),
		name: cookie.name,
		value: cookie.value,
		// Without a domain, Electron makes the cookie host-only.
		...( cookie.domain.startsWith( '.' ) ? { domain: cookie.domain } : {} ),
		path: cookie.path,
		secure: cookie.secure,
		httpOnly: cookie.httpOnly,
		...( cookie.expires > 0 ? { expirationDate: cookie.expires } : {} ),
		...( cookie.sameSite ? { sameSite: SAME_SITE_TO_ELECTRON[ cookie.sameSite ] } : {} ),
	};
}

/**
 * The site preview's cookies, which the agent's browser shares: what the user
 * is signed in to in the preview, the agent is too, and the other way round.
 */
export const sitePreviewCookies = {
	async get(): Promise< BrowserCookie[] > {
		const cookies = await previewCookies().get( {} );
		return cookies.map( toBrowserCookie ).filter( ( cookie ) => cookie !== null );
	},
	async update( { set, removed }: { set: BrowserCookie[]; removed: BrowserCookie[] } ) {
		const cookies = previewCookies();
		await Promise.allSettled( [
			...removed.map( ( cookie ) => cookies.remove( cookieUrl( cookie ), cookie.name ) ),
			...set.map( ( cookie ) => cookies.set( toElectronCookie( cookie ) ) ),
		] );
	},
};
