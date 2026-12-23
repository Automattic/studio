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
	const hasSeparateHome = homeUrl !== '' && homeUrl !== siteUrl;
	if ( ! siteUrl || ( ! hasSeparateHome && siteUrl === newUrl ) ) {
		return;
	}

	let searches = getUrlVariants( siteUrl );
	if ( hasSeparateHome ) {
		const escapeRegex = ( value: string ) => value.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
		// Match the longest URL first and don't mistake the start of a segment for the whole segment.
		const alternatives = searches
			.concat( getUrlVariants( homeUrl ) )
			.sort( ( a, b ) => b.length - a.length )
			.map( escapeRegex );
		searches = [
			String.raw`(?:${ alternatives.join( '|' ) })(?=$|[/?#\s"'<>\\]|%2[Ff]|%3[Ff]|%23)`,
		];
	}

	for ( const urlToReplace of searches ) {
		await using command = await runWpCliCommand(
			site,
			[
				'search-replace',
				urlToReplace,
				newUrl,
				...( hasSeparateHome ? [ '--regex' ] : [] ),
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
