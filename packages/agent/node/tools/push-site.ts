import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { getProviderSites, parseRemoteSite } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { confirmAction } from './confirm-action';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
import { describeSyncOptions, findConnectedSite } from './sync-card';
import { textResult } from './utils';

export const pushSiteTool = defineTool(
	'site_push',
	'Pushes a local WordPress site to one of its remote sites: a WordPress.com or Pressable site, which requires the user to be signed in to WordPress.com, a WordPress site on a server Studio reaches over SSH, or a site on another provider such as Spacefast, which receives a static copy of the whole site. ' +
		'Exports the local site, uploads it, and applies it on the remote site. ' +
		'This can take several minutes depending on site size. ' +
		'Resolve the target first with site_connected_remote_sites: ' +
		'with exactly one attached site, push to it; ' +
		"with several, ask which one (one option per site: label = site name, description = provider and URL) and pass the chosen site's `remoteSite`; " +
		'with none, ask in plain text for the URL or ID of the WordPress.com site to push to, without AskUserQuestion, and wait for the reply.',
	{
		nameOrPath: Type.String( { description: 'The local site name or file system path' } ),
		remoteSite: Type.String( {
			description:
				'The remote site to push to: the `remoteSite` of an entry from site_connected_remote_sites, a WordPress.com site URL or numeric site ID, or `ssh:<user@host:/path/to/wordpress>` for a site on a server the user named',
		} ),
		options: Type.Optional(
			Type.String( {
				description:
					'Comma-separated sync options: all, sqls, uploads, plugins, themes, contents. Defaults to "all". A provider that receives a static copy always gets the whole site.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const options = args.options ?? 'all';
			const refusal = await confirmAction( context.host, async () => {
				const connected = await findConnectedSite( context.host, site, args.remoteSite );
				const remoteUrl = connected?.site.url ?? args.remoteSite;
				const isStatic =
					getProviderSites( parseRemoteSite( args.remoteSite ).provider ).content === 'static';
				const synced = isStatic ? undefined : describeSyncOptions( options );
				const launches =
					connected && 'launchAfterPush' in connected.site && connected.site.launchAfterPush;
				return {
					heading: synced?.selection
						? /* translators: 1: local site name, 2: remote site URL, 3: sync options, such as "sqls, uploads" */
						  sprintf( __( 'Push “%1$s” to %2$s (%3$s)' ), site.name, remoteUrl, synced.selection )
						: /* translators: 1: local site name, 2: remote site URL */
						  sprintf( __( 'Push “%1$s” to %2$s' ), site.name, remoteUrl ),
					details: [
						...( isStatic
							? [ __( 'Replaces the whole remote site with a static copy of the local site.' ) ]
							: [] ),
						...( synced?.database
							? [ __( 'Replaces the remote site’s database with the local site’s.' ) ]
							: [] ),
						...( synced?.files
							? [ __( 'Overwrites files in the remote site’s wp-content with the local site’s.' ) ]
							: [] ),
						...( launches ? [ __( 'Launches the remote site, so it becomes public.' ) ] : [] ),
					],
				};
			} );
			if ( refusal ) {
				return refusal;
			}
			const remoteSite = await context.host.sync.push(
				site,
				options,
				args.remoteSite,
				context.onProgress
			);
			return textResult(
				remoteSite
					? withRemoteEnvironment(
							`Pushed "${ site.name }" to ${ remoteSite.name } (${ remoteSite.url }).`,
							remoteSite
					  )
					: 'Push cancelled.'
			);
		} catch ( error ) {
			throw new Error(
				`Failed to push site: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet:
			'Push a local site to one of its remote sites: WordPress.com (requires signing in), or another provider such as Spacefast. Specify the remote site and sync options (all, sqls, uploads, plugins, themes, contents).',
		annotations: REMOTE_OVERWRITE,
	}
);
