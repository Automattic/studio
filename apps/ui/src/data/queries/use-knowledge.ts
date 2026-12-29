import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import type { KnowledgeRequest } from '@studio/common/sites/knowledge';

const LIST_KEY = [ 'knowledge' ];
const PAGE_KEY = [ 'knowledge-page' ];

export function useKnowledge() {
	const connector = useConnector();
	return useQuery( {
		queryKey: LIST_KEY,
		queryFn: async () => {
			const result = await connector.requestKnowledge( { action: 'list' } );
			if ( 'pages' in result ) return result.pages;
			throw new Error( __( 'Couldn’t load pages.' ) );
		},
		meta: { persist: false },
	} );
}

export function useKnowledgePage( page: number | undefined ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...PAGE_KEY, page ],
		enabled: page !== undefined,
		queryFn: async () => {
			if ( page === undefined ) throw new Error( __( 'Pick a page to open.' ) );
			const result = await connector.requestKnowledge( { action: 'read', page } );
			if ( 'changed' in result ) return result;
			throw new Error( __( 'Couldn’t open the page.' ) );
		},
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
