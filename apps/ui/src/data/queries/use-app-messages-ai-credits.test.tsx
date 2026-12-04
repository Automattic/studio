import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppProviders } from '@/app/app-providers';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { createTestQueryClient } from '@/test/render';
import { useActivePersistentMessages } from './use-app-messages';
import { ASSISTANT_QUOTA_QUERY_KEY } from './use-assistant-quota';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import type { ReactNode } from 'react';

const quotaAt = ( fraction: number ) =>
	( {
		costUsage: 0,
		costCap: 1000000,
		allowanceRemaining: Math.round( 1000000 * ( 1 - fraction ) ),
	} ) as StudioAssistantQuota;

async function renderMessages( fraction: number ) {
	const connector = createFakeConnector();
	connector.getStudioAssistantQuota.mockResolvedValue( quotaAt( fraction ) );
	const queryClient = createTestQueryClient();
	const view = renderHook(
		() => {
			return useActivePersistentMessages();
		},
		{
			wrapper: ( { children }: { children: ReactNode } ) => (
				<AppProviders connector={ connector } queryClient={ queryClient }>
					{ children }
				</AppProviders>
			),
		}
	);
	await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );
	const setUsage = ( next: number ) =>
		act( async () => {
			queryClient.setQueryData( [ ...ASSISTANT_QUOTA_QUERY_KEY, TEST_USER.id ], quotaAt( next ) );
			// TanStack Query notifies observers on a timeout.
			await new Promise( ( resolve ) => setTimeout( resolve ) );
		} );
	const creditsMessages = () =>
		view.result.current.messages.filter( ( message ) => message.id.startsWith( 'ai-credits:' ) );
	const dismiss = () => act( () => view.result.current.dismiss( creditsMessages()[ 0 ] ) );
	return { creditsMessages, setUsage, dismiss };
}

describe( 'AI credits sidebar notice', () => {
	it.each( [
		[ '80%', 0.83, 'warning', 'You’ve used 83% of your AI credits' ],
		[ '90%', 0.93, 'critical', 'You’ve used 93% of your AI credits' ],
		[ 'just short of exhaustion', 0.994, 'critical', 'You’ve used 99% of your AI credits' ],
	] )(
		'warns once usage reaches %s, reporting the live figure',
		async ( _, fraction, intent, title ) => {
			const { creditsMessages } = await renderMessages( fraction );
			await waitFor( () =>
				expect( creditsMessages() ).toEqual( [
					expect.objectContaining( {
						id: `ai-credits:${ intent }`,
						title,
						action: 'add-credits',
					} ),
				] )
			);
		}
	);

	it.each( [
		[ 'below 80%', 0.5 ],
		[ 'once exhausted, which the composer notice shows', 1 ],
	] )( 'stays quiet %s', async ( _, fraction ) => {
		const { creditsMessages, setUsage } = await renderMessages( 0.83 );
		await waitFor( () => expect( creditsMessages() ).toHaveLength( 1 ) );
		await setUsage( fraction );
		expect( creditsMessages() ).toEqual( [] );
	} );

	it( 'stays dismissed while usage sits at the same step', async () => {
		const { creditsMessages, setUsage, dismiss } = await renderMessages( 0.83 );
		await waitFor( () => expect( creditsMessages() ).toHaveLength( 1 ) );
		dismiss();
		await setUsage( 0.85 );
		expect( creditsMessages() ).toEqual( [] );
	} );

	it( 'announces 90% even after the 80% notice was dismissed', async () => {
		const { creditsMessages, setUsage, dismiss } = await renderMessages( 0.83 );
		await waitFor( () => expect( creditsMessages() ).toHaveLength( 1 ) );
		dismiss();
		await setUsage( 0.92 );
		expect( creditsMessages() ).toEqual( [
			expect.objectContaining( {
				id: 'ai-credits:critical',
				title: 'You’ve used 92% of your AI credits',
			} ),
		] );
	} );

	it.each( [
		[ 'a trip through 90%', 0.92 ],
		[ 'a top-up below the dismissed step', 0.5 ],
	] )( 're-arms after %s', async ( _, detour ) => {
		const { creditsMessages, setUsage, dismiss } = await renderMessages( 0.83 );
		await waitFor( () => expect( creditsMessages() ).toHaveLength( 1 ) );
		dismiss();
		await setUsage( detour );
		await setUsage( 0.85 );
		expect( creditsMessages() ).toEqual( [
			expect.objectContaining( { id: 'ai-credits:warning' } ),
		] );
	} );
} );
