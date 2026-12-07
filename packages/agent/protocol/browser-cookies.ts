// The cookies of the browser a Studio app shows sites in, which the agent's
// browser shares: what the user is signed in to there, the agent is too. The
// shape is Playwright's; `expires` is in seconds since the epoch, -1 for a
// cookie that ends with the session.
export interface BrowserCookie {
	name: string;
	value: string;
	// A leading dot makes the cookie apply to subdomains too.
	domain: string;
	path: string;
	expires: number;
	httpOnly: boolean;
	secure: boolean;
	sameSite?: 'Strict' | 'Lax' | 'None';
}

// The messages the agent's CLI process and the app that forked it exchange over
// the Node IPC channel. They are not transport events: the app answers them and
// does not pass them to the UI.
export type BrowserCookiesChildMessage =
	| { type: 'browser-cookies.get'; id: string }
	| { type: 'browser-cookies.update'; set: BrowserCookie[]; removed: BrowserCookie[] };

export type BrowserCookiesParentMessage = {
	type: 'browser-cookies';
	id: string;
	cookies: BrowserCookie[];
};

export function isBrowserCookiesChildMessage(
	message: unknown
): message is BrowserCookiesChildMessage {
	if ( ! message || typeof message !== 'object' ) {
		return false;
	}
	const { type } = message as { type?: unknown };
	return type === 'browser-cookies.get' || type === 'browser-cookies.update';
}
