import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { getProvider, getProviderSites, parseRemoteSite } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { confirmAction } from './confirm-action';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
import { describeSyncOptions, findConnectedSite } from './sync-card';
import { textResult } from './utils';

export const pullSiteTool = defineTool(
	'site_pull',
	'Pulls a remote site to a local WordPress site: a WordPress.com site, which requires the user to be signed in to WordPress.com, or a WordPress site on a server Studio reaches over SSH. ' +
		'Copies the remote site into the local one, which can take several minutes ' +
		'depending on site size. ' +
		'Make sure a local site exists first (create one with site_create if needed); a running local site is stopped during the pull and restarted afterward.',
	{
		nameOrPath: Type.String( { description: 'The local site name or file system path' } ),
		remoteSite: Type.String( {
			description:
				'The remote site to pull from: the `remoteSite` of an entry from site_connected_remote_sites, a WordPress.com site URL or numeric site ID, or `ssh:<user@host:/path/to/wordpress>` for a site on a server the user named',
		} ),
		options: Type.Optional(
			Type.String( {
				description:
					'Comma-separated sync options: all, sqls, uploads, plugins, themes, contents. Defaults to "all".',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const { provider, identifier } = parseRemoteSite( args.remoteSite );
			if ( ! getProviderSites( provider ).pull ) {
				throw new Error(
					`${ getProvider( provider ).label } sites can only be published to, not pulled.`
				);
			}
			const site = await context.host.sites.resolve( args.nameOrPath );
			const options = args.options ?? 'all';
			const refusal = await confirmAction( context.host, async () => {
				const remoteUrl =
					( await findConnectedSite( context.host, site, args.remoteSite ) )?.site.url ??
					args.remoteSite;
				const { database, files, selection } = describeSyncOptions( options );
				return {
					heading: selection
						? /* translators: 1: remote site URL, 2: local site name, 3: sync options, such as "sqls, uploads" */
						  sprintf( __( 'Pull %1$s into “%2$s” (%3$s)' ), remoteUrl, site.name, selection )
						: /* translators: 1: remote site URL, 2: local site name */
						  sprintf( __( 'Pull %1$s into “%2$s”' ), remoteUrl, site.name ),
					details: [
						...( database
							? [ __( 'Replaces the local site’s database with the remote site’s.' ) ]
							: [] ),
						...( files
							? [ __( 'Overwrites files in the local site’s wp-content with the remote site’s.' ) ]
							: [] ),
						__( 'A running local site stops during the pull and restarts afterward.' ),
					],
				};
			} );
			if ( refusal ) {
				return refusal;
			}
			const remoteSite = await context.host.sync.pull(
				site,
				options,
				identifier,
				context.onProgress
			);
			return textResult(
				remoteSite
					? withRemoteEnvironment(
							`Pulled ${ remoteSite.name } (${ remoteSite.url }) into "${ site.name }".`,
							remoteSite
					  )
					: 'Pull cancelled.'
			);
		} catch ( error ) {
			throw new Error(
				`Failed to pull site: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet:
			'Pull a WordPress.com site to a local site. Requires authentication. Specify the remote site URL or ID and sync options.',
		annotations: REMOTE_OVERWRITE,
	}
);
