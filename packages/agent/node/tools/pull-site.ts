import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { getProvider, getProviderSites, parseRemoteSite } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { describeRemoteSite, textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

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
			const { provider } = parseRemoteSite( args.remoteSite );
			if ( ! getProviderSites( provider ).pull ) {
				throw new Error(
					`${ getProvider( provider ).label } sites can only be published to, not pulled.`
				);
			}
			const site = await context.host.sites.resolve( args.nameOrPath );
			const remoteSite = await context.host.sync.pull(
				site,
				args.options ?? 'all',
				args.remoteSite,
				context.onProgress,
				context.signal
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
			throw new ToolError(
				`Failed to pull site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet:
			'Pull a WordPress.com site to a local site. Requires authentication. Specify the remote site URL or ID and sync options.',
		title: () => __( 'Pull a site' ),
		annotations: REMOTE_OVERWRITE,
		confirmation: async ( args, host, createdSites ) => {
			const site = await host.sites.resolve( args.nameOrPath );
			return createdSites?.has( site.path )
				? undefined
				: {
						question: sprintf(
							// translators: %1$s is the name of a local site, %2$s the name and address of a remote site.
							__( 'Pull %2$s into "%1$s"?' ),
							site.name,
							await describeRemoteSite( host, site, args.remoteSite )
						),
						details: [ __( 'This replaces what is in the local site.' ) ],
				  };
		},
	}
);
