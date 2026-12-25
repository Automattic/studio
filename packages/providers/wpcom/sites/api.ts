import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { readAgentIcon } from '../../a2a/icon';
import { wpcomClient } from '../api';
import {
	sitesEndpointResponseSchema,
	pullSiteResponseSchema,
	syncBackupResponseSchema,
	importResponseSchema,
	type ImportResponse,
} from './schemas';
import { transformSitesResponse } from './transform';
import type { SyncOption, SyncSite } from './site';

const SITE_FIELDS = [
	'name',
	'ID',
	'URL',
	'launch_status',
	'is_coming_soon',
	'is_private',
	'plan',
	'capabilities',
	'is_wpcom_atomic',
	'options',
	'jetpack',
	'is_deleted',
	'is_a8c',
	'hosting_provider_guess',
	'environment_type',
	'is_wpcom_staging_site',
	'site_agent',
	'site_agent_name',
	'site_agent_icon',
	'site_agent_models',
	'site_agent_default_model',
].join( ',' );

export async function fetchSyncableSites(
	token: string,
	options: { connectedSiteIds?: number[]; planRequired?: boolean } = {}
): Promise< SyncSite[] > {
	const wpcom = wpcomClient( token );

	const rawResponse = await wpcom.req.get(
		{
			apiNamespace: 'rest/v1.2',
			path: '/me/sites',
		},
		{
			fields: SITE_FIELDS,
			filter: 'atomic,wpcom',
			options: 'created_at',
			site_activity: 'active',
		}
	);

	const parsed = sitesEndpointResponseSchema.parse( rawResponse );
	const sites = transformSitesResponse( parsed.sites, options );
	const icons = new Map< string, Promise< string | undefined > >();
	return Promise.all( sites.map( ( site ) => withAgentIcons( site, icons ) ) );
}

// Swaps each site agent's avatar URL for the image itself, or drops an avatar that can't be read.
async function withAgentIcons(
	site: SyncSite,
	icons: Map< string, Promise< string | undefined > >
): Promise< SyncSite > {
	if ( ! site.agents?.some( ( agent ) => agent.icon ) ) {
		return site;
	}
	const agents = await Promise.all(
		site.agents.map( async ( { icon, ...agent } ) => {
			if ( icon && ! icons.has( icon ) ) {
				icons.set( icon, readAgentIcon( icon ) );
			}
			const image = icon ? await icons.get( icon ) : undefined;
			return image ? { ...agent, icon: image } : agent;
		} )
	);
	return { ...site, agents };
}

export async function initiateBackup(
	token: string,
	remoteSiteId: number,
	options: { optionsToSync: SyncOption[]; includePathList?: string[] }
): Promise< number > {
	const wpcom = wpcomClient( token );

	const body: { options: SyncOption[]; include_path_list?: string[] } = {
		options: options.optionsToSync,
		include_path_list: options.includePathList,
	};

	const rawResponse = await wpcom.req.post( {
		path: `/sites/${ remoteSiteId }/studio-app/sync/backup`,
		apiNamespace: 'wpcom/v2',
		body,
	} );

	const response = pullSiteResponseSchema.parse( rawResponse );
	if ( ! response.success ) {
		throw new Error( 'Backup request failed' );
	}

	return response.backup_id;
}

export type BackupStatus = {
	status: 'in-progress' | 'finished' | 'failed';
	downloadUrl: string | null;
	percent: number;
};

export async function pollBackupStatus(
	token: string,
	remoteSiteId: number,
	backupId: number
): Promise< BackupStatus > {
	const wpcom = wpcomClient( token );

	const rawResponse = await wpcom.req.get( `/sites/${ remoteSiteId }/studio-app/sync/backup`, {
		apiNamespace: 'wpcom/v2',
		backup_id: backupId,
	} );

	const parseResult = syncBackupResponseSchema.safeParse( rawResponse );
	if ( ! parseResult.success ) {
		throw new Error( __( 'Unexpected response from server while checking backup status' ) );
	}
	const response = parseResult.data;
	return {
		status: response.status,
		downloadUrl: response.download_url ?? null,
		percent: response.percent,
	};
}

export async function initiateImport(
	token: string,
	remoteSiteId: number,
	attachmentId: string,
	options?: { optionsToSync?: SyncOption[]; specificSelectionPaths?: string[] }
): Promise< void > {
	const wpcom = wpcomClient( token );

	const formData: [ string, unknown, Record< string, string >? ][] = [];
	formData.push( [ 'import_attachment_id', attachmentId ] );

	if ( options?.specificSelectionPaths?.length ) {
		formData.push( [ 'list_sync_items', options.specificSelectionPaths.join( ',' ) ] );
	}

	if ( options?.optionsToSync ) {
		formData.push( [ 'options', options.optionsToSync.join( ',' ) ] );
	}

	await wpcom.req.post( {
		path: `/sites/${ remoteSiteId }/studio-app/sync/import/initiate`,
		apiNamespace: 'wpcom/v2',
		formData,
	} );
}

export async function launchSite( token: string, remoteSiteId: number ): Promise< void > {
	await wpcomClient( token ).req.post( {
		path: `/sites/${ remoteSiteId }/launch`,
		apiVersion: '1.1',
	} );
}

const hostingEligibilitySchema = z.object( {
	is_eligible: z.boolean(),
	errors: z.array( z.object( { code: z.string(), message: z.string() } ) ),
	warnings: z.record(
		z.string(),
		z.array(
			z.object( {
				name: z.string().optional(),
				description: z.string(),
				domain_names: z.object( { current: z.string(), new: z.string() } ).optional(),
			} )
		)
	),
} );

const hostingTransferStatusSchema = z.object( {
	status: z.string(),
	is_stuck: z.boolean(),
	created_at: z.string(),
} );

const hostingTransferInitiationSchema = z.object( { success: z.literal( true ) } );

export async function fetchHostingEligibility( token: string, siteId: number ) {
	return hostingEligibilitySchema.parse(
		await wpcomClient( token ).req.get( {
			path: `/sites/${ siteId }/automated-transfers/eligibility`,
			apiVersion: '1.1',
		} )
	);
}

export async function initiateHostingTransfer( token: string, siteId: number ): Promise< void > {
	hostingTransferInitiationSchema.parse(
		await wpcomClient( token ).req.post( {
			path: `/sites/${ siteId }/automated-transfers/initiate`,
			apiVersion: '1.1',
			body: { context: 'hosting' },
		} )
	);
}

export async function fetchLatestHostingTransfer( token: string, siteId: number ) {
	try {
		return hostingTransferStatusSchema.parse(
			await wpcomClient( token ).req.get( {
				path: `/sites/${ siteId }/atomic/transfers/latest`,
				apiNamespace: 'wpcom/v2',
			} )
		);
	} catch ( error ) {
		if (
			error &&
			typeof error === 'object' &&
			'error' in error &&
			error.error === 'no_transfer_record'
		) {
			return null;
		}
		throw error;
	}
}

export async function pollImportStatus(
	token: string,
	remoteSiteId: number
): Promise< ImportResponse > {
	const wpcom = wpcomClient( token );

	const rawResponse = await wpcom.req.get( `/sites/${ remoteSiteId }/studio-app/sync/import`, {
		apiNamespace: 'wpcom/v2',
	} );

	return importResponseSchema.parse( rawResponse );
}

export async function checkBackupSize( url: string ): Promise< number > {
	const response = await fetch( url, { method: 'HEAD' } );
	if ( ! response.ok ) {
		throw new Error( `Failed to fetch backup size: ${ response.statusText }` );
	}
	const contentLength = response.headers.get( 'content-length' );
	if ( ! contentLength ) {
		return 0;
	}
	return parseInt( contentLength, 10 );
}

export async function fetchLatestRewindId(
	token: string,
	remoteSiteId: number
): Promise< string > {
	const wpcom = wpcomClient( token );

	const rawResponse = await wpcom.req.get(
		`/sites/${ remoteSiteId }/studio-app/sync/get-latest-rewind-id`,
		{ apiNamespace: 'wpcom/v2' }
	);

	const parsed = z.object( { success: z.boolean(), rewind_id: z.string() } ).parse( rawResponse );

	if ( ! parsed.success || ! parsed.rewind_id ) {
		throw new Error( 'No rewind ID available' );
	}

	return parsed.rewind_id;
}

// Jetpack gives these reasons when the site has no plan that includes Backup, or VaultPress has
// never set the site up.
export async function lacksJetpackBackup(
	token: string,
	remoteSiteId: number
): Promise< boolean > {
	const rawResponse = await wpcomClient( token ).req.get( `/sites/${ remoteSiteId }/rewind`, {
		apiNamespace: 'wpcom/v2',
	} );
	const { reason } = z.object( { reason: z.string().optional() } ).parse( rawResponse );
	return reason === 'missing_plan' || reason === 'no_site_found';
}

/** Raw contents of a remote backup directory (rewind backup `ls`), keyed by entry name. */
export async function fetchRemoteFileTreeContents(
	token: string,
	remoteSiteId: number,
	rewindId: string,
	treePath: string
): Promise< Record< string, unknown > > {
	const wpcom = wpcomClient( token );

	const rawResponse = await wpcom.req.post( {
		path: `/sites/${ remoteSiteId }/rewind/backup/ls`,
		apiNamespace: 'wpcom/v2',
		body: { backup_id: rewindId, path: treePath },
	} );

	const parsed = z
		.object( {
			ok: z.boolean(),
			error: z.string().optional(),
			contents: z.record( z.string(), z.unknown() ).optional(),
		} )
		.parse( rawResponse );

	if ( ! parsed.ok ) {
		throw new Error( parsed.error || 'Failed to fetch remote file tree' );
	}
	return parsed.contents ?? {};
}
