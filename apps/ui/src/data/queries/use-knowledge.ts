import { knowledgePageSummarySchema } from '@studio/common/sites/knowledge';
import { parseRemoteSite } from '@studio/providers';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { useConnector } from '@/data/core';
import type { KnowledgeRequest } from '@studio/common/sites/knowledge';

const LIST_KEY = [ 'knowledge' ];
const PAGE_KEY = [ 'knowledge-page' ];
const sitePages = z.array( knowledgePageSummarySchema );
const sitePage = knowledgePageSummarySchema.extend( {
	content: z.string(),
	modified: z.union( [ z.iso.datetime(), z.literal( '' ) ] ),
	changedBy: z.string().nullable(),
} );
const unavailable = z.object( { unavailable: z.enum( [ 'missing', 'refused' ] ) } );

export class KnowledgeUnavailable extends Error {
	constructor( reason: 'missing' | 'refused' ) {
		super(
			reason === 'missing'
				? __( "This site doesn't have Knowledge." )
				: __( "You don't have access to this site's Knowledge." )
		);
	}
}

async function readSiteKnowledge(
	connector: ReturnType< typeof useConnector >,
	site: string,
	page?: number
) {
	const { provider, identifier } = parseRemoteSite( site );
	if ( ! identifier ) throw new Error( __( 'Couldn’t load pages.' ) );
	const result = await connector.runSitesAction(
		provider,
		page === undefined ? 'knowledgePages' : 'knowledgePage',
		{ site: identifier, ...( page !== undefined && { page: String( page ) } ) }
	);
	const status = unavailable.safeParse( result ).data;
	if ( status ) throw new KnowledgeUnavailable( status.unavailable );
	return result;
}

export function useKnowledge( site?: string ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: site ? [ 'site-knowledge', site ] : LIST_KEY,
		queryFn: async () => {
			if ( site ) {
				const result = sitePages.safeParse( await readSiteKnowledge( connector, site ) );
				if ( result.success ) return result.data;
			} else {
				const result = await connector.requestKnowledge( { action: 'list' } );
				if ( 'pages' in result ) return result.pages;
			}
			throw new Error( __( 'Couldn’t load pages.' ) );
		},
		retry: site ? false : undefined,
		meta: { persist: false },
	} );
}

export function useKnowledgePage( page: number, site?: string ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: site ? [ 'site-knowledge', site, page ] : [ ...PAGE_KEY, page ],
		queryFn: async () => {
			if ( site ) {
				const result = sitePage.safeParse( await readSiteKnowledge( connector, site, page ) );
				if ( result.success && result.data.id === page ) return result.data;
			} else {
				const result = await connector.requestKnowledge( { action: 'read', page } );
				if ( 'changed' in result ) return result;
			}
			throw new Error( __( 'Couldn’t open the page.' ) );
		},
		retry: site ? false : undefined,
		meta: { persist: false },
	} );
}

export function useChangeKnowledge() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( request: Exclude< KnowledgeRequest, { action: 'list' | 'read' } > ) =>
			connector.requestKnowledge( request ),
		onSuccess: async () => {
			await Promise.all( [
				queryClient.invalidateQueries( { queryKey: LIST_KEY } ),
				queryClient.invalidateQueries( { queryKey: PAGE_KEY } ),
			] );
		},
	} );
}
