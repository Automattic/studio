import { __, _n, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { deleteEach } from './delete-each';

export const deleteSiteTool = defineTool(
	'site_delete',
	'Deletes WordPress sites. Removes each site and its chats from Studio, this chat too when it belongs to one of them, and optionally moves their files to trash.',
	{
		sites: Type.Array( Type.String(), {
			minItems: 1,
			description: 'The name or file system path of every site to delete',
		} ),
		deleteFiles: Type.Optional(
			Type.Boolean( {
				description: 'Move site files to trash. Defaults to true. Set to false to keep files.',
			} )
		),
	},
	async ( args, context ) => {
		const { sites } = context.host;
		return deleteEach( args.sites, 'site', async ( nameOrPath ) => {
			const site = await sites.resolve( nameOrPath );
			const { warnings } = await sites.delete( site, args.deleteFiles ?? true, context.onProgress );
			return [ `Site "${ site.name }" deleted.`, ...warnings ].join( '\n' );
		} );
	},
	{
		promptSnippet:
			'Delete one or more sites and their chats from Studio and optionally move their files to trash',
		title: () => __( 'Delete sites' ),
		annotations: LOCAL_OVERWRITE,
		confirmation: async ( args, host, createdSites ) => {
			const sites = await Promise.all( args.sites.map( ( name ) => host.sites.resolve( name ) ) );
			if ( sites.every( ( { path } ) => createdSites?.has( path ) ) ) {
				return undefined;
			}
			const question =
				sites.length === 1
					? // translators: %s is the name of a site.
					  sprintf( __( 'Delete the site "%s"?' ), sites[ 0 ].name )
					: sprintf(
							// translators: %d is a number of sites.
							_n( 'Delete %d site?', 'Delete %d sites?', sites.length ),
							sites.length
					  );
			return {
				question,
				details: [
					...sites.map( ( { name, path } ) => `${ name } (${ path })` ),
					args.deleteFiles ?? true
						? __( 'Chats are deleted, and files move to the trash.' )
						: __( 'Chats are deleted. Files stay on your computer.' ),
				],
			};
		},
	}
);
