import { RecommendedPHPVersion, SupportedPHPVersions } from '@studio/common/types/php-versions';
import { readSiteFacts } from '../site-facts';
import { __ } from '@wordpress/i18n';
import path from 'node:path';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { failsAs, slugify, textResult, wpEval } from './utils';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

/**
 * PHP that deletes the placeholder content wp_install_defaults()
 * (wp-admin/includes/upgrade.php) gives a new site: the "Hello world!" post,
 * with its comment, and the "Sample Page". Each is identified as WordPress
 * made it, by its ID, type, slug and the guid home_url()/?p=1 or
 * home_url()/?page_id=2, and only while it is unedited, its modified time
 * still its publish time. The Privacy Policy draft stays: it is not public and
 * wp_page_for_privacy_policy names it.
 */
const DELETE_INSTALL_DEFAULTS_PHP = `foreach ( array(
	array( 1, 'post', '/?p=1', array( 'hello-world', sanitize_title( _x( 'hello-world', 'Default post slug' ) ) ) ),
	array( 2, 'page', '/?page_id=2', array( 'sample-page', __( 'sample-page' ) ) ),
) as list( $id, $type, $guid, $slugs ) ) {
	$post = get_post( $id );
	if ( $post && $type === $post->post_type && 'publish' === $post->post_status
		&& in_array( $post->post_name, $slugs, true )
		&& substr( $post->guid, -strlen( $guid ) ) === $guid
		&& $post->post_modified_gmt === $post->post_date_gmt ) {
		wp_delete_post( $id, true );
	}
}`;

/** Deletes a new site's "Hello world!" post and "Sample Page", while unedited. */
export async function deleteInstallDefaults(
	host: StudioAgentHost,
	site: HostSite
): Promise< void > {
	await wpEval( host, site, DELETE_INSTALL_DEFAULTS_PHP );
}

export const createSiteTool = defineTool(
	'site_create',
	'Creates a new WordPress site. Automatically sets up the site directory, installs WordPress, registers the site, and starts the server. Returns the site URL and credentials.',
	{
		name: Type.String( { description: 'The name for the new site (e.g., "My Coffee Shop")' } ),
		wpVersion: Type.Optional(
			Type.String( {
				description:
					'WordPress version: "auto-update" (the default) keeps the site on the latest release, "nightly", or a pinned version (e.g., "6.4", "6.4.1"). Set it only when the user asks for a version.',
			} )
		),
		phpVersion: Type.Optional(
			Type.Enum( SupportedPHPVersions, {
				description: `PHP version. Defaults to ${ RecommendedPHPVersion }. Set it only when the user asks for a version.`,
			} )
		),
	},
	( args, context ) =>
		failsAs( 'Failed to create site', async () => {
			const slug = slugify( args.name );
			if ( ! slug ) {
				throw new Error( 'Site name must contain at least one ASCII letter or digit (a-z, 0-9).' );
			}
			const host = context.host;
			await host.sites.create( args.name, path.join( host.sitesRoot, slug ), context.onProgress, {
				wpVersion: args.wpVersion,
				phpVersion: args.phpVersion,
			} );

			const site = await context.host.sites.resolve( args.name );
			// A site the agent makes starts without WordPress's placeholder content;
			// the site works the same if it stays.
			await deleteInstallDefaults( host, site ).catch( () => undefined );
			const url = site.url;
			await context.host.selectSite?.( {
				id: site.id,
				name: site.name,
				path: site.path,
				running: true,
			} );
			return {
				...textResult(
					JSON.stringify(
						{
							id: site.id,
							name: site.name,
							path: site.path,
							url,
							adminUrl: `${ url }/wp-admin`,
							username: 'admin',
							password: site.adminPassword,
							phpVersion: site.phpVersion,
							facts: ( await readSiteFacts( context.host, site.path ) ).flat(),
						},
						null,
						2
					)
				),
				studioArtifacts: [
					{
						type: 'site-preview',
						widgetProps: {
							path: '/',
							siteId: site.id,
							siteName: site.name,
							sitePath: site.path,
							url,
						},
					},
				],
			};
		} ),
	{
		promptSnippet:
			'Create a new WordPress site (name only — handles everything automatically; takes a WordPress and PHP version when the user asks for one)',
		title: () => __( 'Create a site' ),
		annotations: LOCAL_CHANGE,
		siteParam: 'name',
		reportsChecks: true,
	}
);
