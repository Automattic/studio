import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const readUrlOption = async ( site: ConfigSite, option: 'siteurl' | 'home' ) => {
	await using command = await runWpCliCommand(
		site,
		[ 'option', 'get', option, '--skip-plugins', '--skip-themes' ],
		{ phpVersion: DEFAULT_PHP_VERSION }
	);
	return ( await command.response.stdoutText ).trim();
};

const getUrlVariants = ( url: string ) => {
	const urlWithoutProtocol = url.replace( /^https?:\/\//, '' );

	return [
		`http://${ urlWithoutProtocol }`,
		`https://${ urlWithoutProtocol }`,
		// e.g. "posterUrl" for videos uses encoded URLs
		`http%3A%2F%2F${ urlWithoutProtocol }`,
		`https%3A%2F%2F${ urlWithoutProtocol }`,
		// e.g. Elementor plugin uses escaped URLs
		String.raw`http:\/\/${ urlWithoutProtocol }`,
		String.raw`https:\/\/${ urlWithoutProtocol }`,
	];
};

// Search the database for the old site URL and replace it with the new one.
export const updateSiteUrl = async ( site: ConfigSite, { includeHome = false } = {} ) => {
	const newUrl = getSiteUrl( site );
	const siteUrl = await readUrlOption( site, 'siteurl' );
	const homeUrl = includeHome ? await readUrlOption( site, 'home' ) : '';
	const withoutProtocol = ( url: string ) => url.replace( /^https?:\/\//, '' );
	// A home URL that only differs by protocol is already covered by the siteurl search.
	const hasSeparateHome =
		homeUrl !== '' && withoutProtocol( homeUrl ) !== withoutProtocol( siteUrl );
	// Only a URL that contains the other (such as a subdirectory install) can't be replaced
	// with a plain search, because the shorter URL would match the start of the longer one.
	const isNested =
		hasSeparateHome &&
		( withoutProtocol( siteUrl ).startsWith( withoutProtocol( homeUrl ) ) ||
			withoutProtocol( homeUrl ).startsWith( withoutProtocol( siteUrl ) ) );
	if ( ! siteUrl || ( ! hasSeparateHome && siteUrl === newUrl ) ) {
		return;
	}

	let searches = getUrlVariants( siteUrl ).map( ( search ) => ( { search, replace: newUrl } ) );
	if ( hasSeparateHome && ! isNested ) {
		searches = searches.concat(
			getUrlVariants( homeUrl ).map( ( search ) => ( { search, replace: newUrl } ) )
		);
	}
	if ( isNested ) {
		const escapeRegex = ( value: string ) => value.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
		const escapeSlashes = ( value: string ) => value.replace( /[\\/]/g, '\\$&' );
		// Each style (plain, encoded, JSON-escaped) gets its own pass, with the URL and its
		// replacement written in that style. Longer URLs go first, so a siteurl with a path
		// is replaced whole, and a URL is only replaced when the next character ends it.
		searches = [ ( value: string ) => value, encodeURIComponent, escapeSlashes ].map(
			( format ) => {
				const alternatives = [ siteUrl, homeUrl ]
					.flatMap( ( url ) => {
						const urlWithoutProtocol = url.replace( /^https?:\/\//, '' );
						return [ `http://${ urlWithoutProtocol }`, `https://${ urlWithoutProtocol }` ];
					} )
					.sort( ( a, b ) => b.length - a.length )
					.map( ( url ) => escapeRegex( format( url ) ) );
				return {
					search: String.raw`(?:${ alternatives.join( '|' ) })(?![\w-]|[.:]\w)`,
					// A backslash in a regex replacement has to be doubled to stay a backslash.
					replace: format( newUrl ).replace( /\\/g, '\\\\' ),
				};
			}
		);
	}

	for ( const { search: urlToReplace, replace } of searches ) {
		await using command = await runWpCliCommand(
			site,
			[
				'search-replace',
				urlToReplace,
				replace,
				...( isNested ? [ '--regex' ] : [] ),
				'--skip-columns=guid',
				'--skip-plugins',
				'--skip-themes',
			],
			{ phpVersion: DEFAULT_PHP_VERSION }
		);

		const stderr = await command.response.stderrText;
		const exitCode = await command.response.exitCode;

		if ( stderr ) {
			console.error( `Warning during replacing URLs (${ urlToReplace }): ${ stderr }` );
		}

		if ( exitCode ) {
			console.error( `Error during replacing URLs (${ urlToReplace }), Exit Code: ${ exitCode }` );
		}
	}
};
