import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_READ } from './define-tool';
import { dataResult } from './utils';
import type { StudioAgentHost } from '@studio/agent/node/host';

// Each host's sites, by its key. A host that fails to list leaves the rest of
// the listing intact.
async function listHostSites( host: StudioAgentHost ) {
	return Object.fromEntries(
		await Promise.all(
			Object.values( host.remoteHosts ).flatMap( ( remoteHost ) =>
				remoteHost.sites
					? [
							remoteHost.sites.list().then( ( listing ) => [ remoteHost.sites?.listKey, listing ] ),
					  ]
					: []
			)
		)
	);
}

export const listSitesTool = defineTool(
	'site_list',
	"Lists the user's sites: local Studio sites with their name, path, URL, and running status, and the WordPress.com sites their login reaches, with their WordPress.com site IDs.",
	{},
	async ( _args, { host } ) => {
		try {
			const [ local, hosts ] = await Promise.all( [ host.sites.list(), listHostSites( host ) ] );
			return dataResult( {
				local: local.map( ( { id, name, path, url, running, operation } ) => ( {
					id,
					name,
					path,
					url,
					running,
					...( operation && { operation } ),
				} ) ),
				wordpressCom: { signedIn: false, sites: [] },
				...hosts,
			} );
		} catch ( error ) {
			throw new Error(
				`Failed to list sites: ${ error instanceof Error ? error.message : String( error ) }`
			);
		}
	},
	{
		promptSnippet: 'List local and WordPress.com sites with their status',
		title: () => __( 'List sites' ),
		outputSchema: Type.Object( {
			local: Type.Array(
				Type.Object( {
					id: Type.String(),
					name: Type.String(),
					path: Type.String(),
					url: Type.String(),
					running: Type.Boolean(),
				} )
			),
			wordpressCom: Type.Object( {
				signedIn: Type.Boolean(),
				sites: Type.Array( Type.Object( {} ), {
					description: 'Each site has its WordPress.com site ID as `id`.',
				} ),
				error: Type.Optional(
					Type.String( { description: 'Why the WordPress.com sites could not be read.' } )
				),
			} ),
		} ),
		annotations: REMOTE_READ,
	}
);
