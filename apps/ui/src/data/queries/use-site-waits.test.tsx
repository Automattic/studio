import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ConnectorProvider } from '@/data/core';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { useBotChatStatus } from './use-site-waits';
import type { ReactNode } from 'react';

it( 'keeps earlier steps when a later read only has the latest ones', async () => {
	const site = makeSite( { id: 'one', running: true } );
	const connector = createFakeConnector( { sites: [ site ] } );
	const rows = ( from: number, to: number ) =>
		Array.from( { length: to - from }, ( _, index ) => ( { id: `m${ from + index }` } ) );
	const known: unknown[] = [];
	connector.runSitesAction.mockImplementation( async ( _provider, _action, input ) => {
		known.push( input?.known );
		return known.length === 1
			? { messageCount: 100, messages: rows( 0, 100 ) }
			: { messageCount: 102, messages: rows( 50, 102 ) };
	} );
	const client = new QueryClient();
	const { result } = renderHook( () => useBotChatStatus( site, 'chat', 'bot', false, true ), {
		wrapper: ( { children }: { children: ReactNode } ) => (
			<QueryClientProvider client={ client }>
				<ConnectorProvider connector={ connector }>{ children }</ConnectorProvider>
			</QueryClientProvider>
		),
	} );
	await waitFor( () => expect( result.current.data?.messages ).toHaveLength( 100 ) );
	await act( () => result.current.refetch() );
	await waitFor( () =>
		expect( result.current.data?.messages?.map( ( { id } ) => id ) ).toEqual(
			rows( 0, 102 ).map( ( { id } ) => id )
		)
	);
	expect( known ).toEqual( [ '0', '100' ] );
} );
