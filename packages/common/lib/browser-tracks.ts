// In this order: other browsers' user agents also name Chrome and Safari. On iOS each has its own token.
const BROWSERS: [ name: string, version: RegExp ][] = [
	[ 'edge', /Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/ ],
	[ 'opera', /(?:OPR|OPT)\/(\d+(?:\.\d+)?)/ ],
	[ 'samsung', /SamsungBrowser\/(\d+(?:\.\d+)?)/ ],
	[ 'firefox', /(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/ ],
	[ 'chrome', /(?:Chrome|CriOS)\/(\d+(?:\.\d+)?)/ ],
	[ 'safari', /Version\/(\d+(?:\.\d+)?).*Safari\// ],
];

export interface BrowserTracksProps {
	browser_name: string;
	browser_version: string;
}

// The browser a user agent names, as Tracks events report it.
export function getBrowserTracksProps( userAgent = '' ): BrowserTracksProps | undefined {
	for ( const [ browser_name, version ] of BROWSERS ) {
		const match = version.exec( userAgent );
		if ( match ) {
			return { browser_name, browser_version: match[ 1 ] };
		}
	}
	return undefined;
}
