import { readBlobAsDataUrl } from '@studio/agent/protocol/composer-attachments';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';

const LOCAL_MEDIA_QUERY_KEY = [ 'local-media' ] as const;

// Resolves a local media file to a `data:` URL. A data URL needs no
// revocation lifecycle (unlike object URLs, which break under StrictMode's
// double-invoked effects) and is allowed by the desktop renderer CSP.
function mediaQuery( connector: ReturnType< typeof useConnector >, path: string | null ) {
	return queryOptions( {
		queryKey: [ ...LOCAL_MEDIA_QUERY_KEY, path ],
		queryFn: async () => {
			const file = await connector.readLocalMediaFile( path! );
			return readBlobAsDataUrl( new Blob( [ file.data ], { type: file.mimeType } ) );
		},
		enabled: !! path,
		// Screenshot files are immutable once written, so a cached read stays
		// valid for the lifetime of the app; the cache also prevents re-reading
		// multi-MB files over IPC when the conversation remounts.
		staleTime: Infinity,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
		// Too large to write to localStorage on every cache change.
		meta: { persist: false },
	} );
}

export function useLocalMediaDataUrl( path: string | null ) {
	return useQuery( mediaQuery( useConnector(), path ) );
}

export function useLoadLocalMedia() {
	const connector = useConnector();
	const client = useQueryClient();
	return ( path: string ) => client.fetchQuery( mediaQuery( connector, path ) );
}
