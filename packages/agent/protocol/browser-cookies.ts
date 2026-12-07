// A cookie of the browser a Studio app shows sites in, which the agent's
// browser shares. Playwright's shape: `expires` is in seconds since the epoch,
// -1 for a session cookie, and a leading dot on `domain` covers subdomains.
export interface BrowserCookie {
	name: string;
	value: string;
	domain: string;
	path: string;
	expires: number;
	httpOnly: boolean;
	secure: boolean;
	sameSite?: 'Strict' | 'Lax' | 'None';
}
