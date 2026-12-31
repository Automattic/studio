import { getPushUsersWarning, pushesDatabase } from '@studio/common/lib/sync/push-warnings';
import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { getProviderSites, parseRemoteSite } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { describeRemoteSite, textResult } from '@studio/agent/core/tools/utils';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { SyncOption } from '@studio/common/types/sync';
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
		'Users are never published: when a push to a WordPress site includes the database, posts by authors who aren’t users of the live site are credited to an administrator there. Say so on the confirmation card, or in your reply when there is no card. ' +
		'Resolve the target first with site_connected_remote_sites: ' +
		'with exactly one attached site, that is the target; ' +
		"with several, ask which one (one option per site: label = site name, description = provider and URL) and pass the chosen site's `remoteSite`; " +
		'with none, when the user wants Pressable or you suggest it, say to choose **Publish → Connect to an existing site** and pick a Pressable site they already have, listed with their WordPress.com sites, since Publish creates none there; ' +
		'with none otherwise, ask in plain text for the URL or ID of the WordPress.com site to push to only when the conversation points to one the user already has, without AskUserQuestion, and wait for the reply; ' +
		'without such a site, neither ask for a URL nor offer another site: say that Publish in WordPress Studio creates a site for it. ' +
		'A push that includes the database (options all or sqls) replaces the live database, so it fails when posts, pages, media, templates, menus, patterns, styles, comments or, over SSH, WooCommerce orders changed on the live site since the last database pull or push, or when Studio could not check, and the error says which. ' +
		'Then tell the user what changed and that publishing would lose it, and ask whether to publish anyway. If you suggest pulling instead, say that a pull keeps the live changes but replaces the local site, losing its unpublished changes. Call it again with overwriteLiveChanges only when they choose to publish anyway.',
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
		overwriteLiveChanges: Type.Optional(
			Type.Boolean( {
				description:
					'Replace what changed on the live site since the last pull or push. Only after a push failed because the live site changed and the user chose to publish anyway.',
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
				context.signal,
				{ overwriteLiveChanges: args.overwriteLiveChanges }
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
			const question = sprintf(
				// translators: %1$s is the name of a local site, %2$s the name and address of a remote site.
				__( 'Push "%1$s" to %2$s? This replaces what is on the remote site.' ),
				site.name,
				await describeRemoteSite( host, site, args.remoteSite )
			);
			const options = ( args.options ?? 'all' ).split( ',' ).map( ( option ) => option.trim() );
			const { content } = getProviderSites( parseRemoteSite( args.remoteSite ).provider );
			return content === 'archive' && pushesDatabase( options as SyncOption[] )
				? `${ question } ${ getPushUsersWarning() }`
				: question;
		},
	}
);
