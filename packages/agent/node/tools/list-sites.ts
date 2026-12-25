import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_READ } from '@studio/agent/core/tools/define-tool';
import { dataResult } from '@studio/agent/core/tools/utils';
import type { StudioAgentHost } from '@studio/agent/core/host';
import { ToolError } from '@studio/agent/core/tools/tool-error';

// The WordPress.com sites the stored login can reach. A failure here leaves the
// local listing intact.
async function listWpcomSites( host: StudioAgentHost ) {
	if ( ! ( await host.wpcom.token() ) ) {
		return { signedIn: false, sites: [] };
	}
	try {
		return { signedIn: true, sites: await host.wpcom.sites() };
	} catch ( error ) {
		return {
			signedIn: true,
			sites: [],
			error: error instanceof Error ? error.message : String( error ),
		};
	}
}

export const listSitesTool = defineTool(
	'site_list',
	"Lists the user's sites: local Studio sites with their name, path, URL, and running status, and the WordPress.com sites their login reaches, with their WordPress.com site IDs.",
	{},
	async ( _args, { host } ) => {
		try {
			const [ local, wordpressCom ] = await Promise.all( [
				host.sites.list(),
				listWpcomSites( host ),
			] );
			return dataResult( { local, wordpressCom } );
		} catch ( error ) {
			throw new ToolError(
				`Failed to list sites: ${ error instanceof Error ? error.message : String( error ) }`,
				error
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
					port: Type.Number(),
					phpVersion: Type.String(),
					running: Type.Boolean(),
					customDomain: Type.Optional( Type.String() ),
					adminUsername: Type.Optional( Type.String() ),
					emailPath: Type.Optional( Type.String() ),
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
