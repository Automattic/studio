import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import type { SharedDocumentRequest } from '@studio/common/sites/shared-documents';

const LIST_KEY = [ 'shared-documents' ];

export function useSharedDocuments() {
	const connector = useConnector();
	return useQuery( {
		queryKey: LIST_KEY,
		queryFn: async () => {
			const result = await connector.requestSharedDocuments( { action: 'list' } );
			if ( 'documents' in result ) return result.documents;
			throw new Error( __( 'Couldn’t load shared documents.' ) );
		},
		meta: { persist: false },
	} );
}

export function useSharedDocument( document: number ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'shared-document', document ],
		queryFn: async () => {
			const result = await connector.requestSharedDocuments( { action: 'read', document } );
			if ( 'changed' in result ) return result;
			throw new Error( __( 'Couldn’t open the document.' ) );
		},
		gcTime: 0,
		meta: { persist: false },
	} );
}

export function useChangeSharedDocument() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( request: Exclude< SharedDocumentRequest, { action: 'list' | 'read' } > ) =>
			connector.requestSharedDocuments( request ),
		onSuccess: () => {
			void queryClient.invalidateQueries( { queryKey: LIST_KEY } );
		},
	} );
}
