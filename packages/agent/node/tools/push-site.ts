import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { describeRemoteSite, textResult } from '@studio/agent/core/tools/utils';
import type { StudioAgentHost } from '@studio/agent/core/host';
import { ToolError } from '@studio/agent/core/tools/tool-error';

// A WordPress.com production site still on the address WordPress.com gave it, which a domain of
// its own would replace. Other providers don't report `isStaging`, so they get no note.
async function domainNote(
	host: StudioAgentHost,
	site: { url: string; isStaging?: boolean }
): Promise< string > {
	if ( site.isStaging !== false ) {
		return '';
	}
	const domains = await host.domains.list( site.url ).catch( () => [] );
	if ( ! domains.length || domains.some( ( domain ) => domain.kind !== 'address' ) ) {
		return '';
	}
	return `\nThe site has no domain of its own yet: visitors reach it at ${ site.url }. Suggest getting one, once; if the user wants it, load the \`domains\` skill.`;
}

export const pushSiteTool = defineTool(
	'site_push',
	'Pushes a local WordPress site to one of its remote sites: a WordPress.com or Pressable site, which requires the user to be signed in to WordPress.com, a WordPress site on a server Studio reaches over SSH, or a site on another provider such as Spacefast, which receives a static copy of the whole site. ' +
		'Exports the local site, uploads it, and applies it on the remote site. ' +
		'This can take several minutes depending on site size. ' +
		'Resolve the target first with site_connected_remote_sites: ' +
		'with exactly one attached site, that is the target; ' +
		"with several, ask which one (one option per site: label = site name, description = provider and URL) and pass the chosen site's `remoteSite`; " +
		'with none, push to a WordPress.com site the user already has only when the conversation points to one (they gave its URL or name, or said they made a site for this one): ask in plain text for its URL or ID if they have not given it, without AskUserQuestion, and wait for the reply. ' +
		'With none and no such hint, do not ask for a URL or offer to push to another site: say the site is not published anywhere yet, and that Publish in WordPress Studio creates a new site for it.',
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
			const remoteSite = await context.host.sync.push(
				site,
				args.options ?? 'all',
				args.remoteSite,
				context.onProgress,
				context.signal
			);
			if ( ! remoteSite ) {
				return textResult( 'Push cancelled.' );
			}
			return textResult(
				withRemoteEnvironment(
					`Pushed "${ site.name }" to ${ remoteSite.name } (${ remoteSite.url }).`,
					remoteSite
				) + ( await domainNote( context.host, remoteSite ) )
			);
		} catch ( error ) {
			throw new ToolError(
				`Failed to push site: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{
		promptSnippet:
			'Push a local site to one of its remote sites: WordPress.com (requires signing in), or another provider such as Spacefast. Specify the remote site and sync options (all, sqls, uploads, plugins, themes, contents).',
		title: () => __( 'Push a site' ),
		annotations: REMOTE_OVERWRITE,
		confirmation: async ( args, host ) => {
			const site = await host.sites.resolve( args.nameOrPath );
			return sprintf(
				// translators: %1$s is the name of a local site, %2$s the name and address of a remote site.
				__( 'Push "%1$s" to %2$s? This replaces what is on the remote site.' ),
				site.name,
				await describeRemoteSite( host, site, args.remoteSite )
			);
		},
	}
);
