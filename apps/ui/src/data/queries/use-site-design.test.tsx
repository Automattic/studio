import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSiteDesign } from './use-site-design';
import type { SiteDetails } from '@/data/core';
import type { ReactNode } from 'react';

const getSiteDesign = vi.fn( async () => null );
vi.mock( '@/data/core', () => ( { useConnector: () => ( { getSiteDesign } ) } ) );

afterEach( () => {
	focusManager.setFocused( undefined );
	getSiteDesign.mockClear();
} );

it.each( [
	[ false, 1 ],
	[ true, 2 ],
] )( 're-reads on window focus only while showing: %s', async ( showing, reads ) => {
	const client = new QueryClient();
	const wrapper = ( { children }: { children: ReactNode } ) => (
		<QueryClientProvider client={ client }>{ children }</QueryClientProvider>
	);
	const { result } = renderHook(
		() => useSiteDesign( { id: 'one', running: true } as SiteDetails, { showing } ),
		{ wrapper }
	);
	await waitFor( () => expect( result.current.isSuccess ).toBe( true ) );
	await act( async () => {
		focusManager.setFocused( false );
		focusManager.setFocused( true );
	} );
	expect( getSiteDesign ).toHaveBeenCalledTimes( reads );
} );
