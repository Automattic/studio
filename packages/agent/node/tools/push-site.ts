import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
import { textResult } from './utils';
import type { StudioAgentHost } from '@studio/agent/node/host';

// A production site still on the address WordPress.com gave it, which a domain of its own would
// replace. Any other site, or one whose domains can't be read, gets no note.
async function domainNote(
	host: StudioAgentHost,
	site: { url: string; isStaging?: boolean }
): Promise< string > {
	if ( site.isStaging ) {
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
			const remoteSite = await context.host.sync.push(
				site,
				args.options ?? 'all',
				args.remoteSite,
				context.onProgress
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
