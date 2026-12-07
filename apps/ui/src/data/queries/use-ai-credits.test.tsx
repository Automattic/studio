import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppProviders } from '@/app/app-providers';
import { createFakeConnector } from '@/test/fake-connector';
import { createTestQueryClient } from '@/test/render';
import { useStudioAssistantQuota } from './use-assistant-quota';
import { useIsOutOfAiCredits } from './use-is-out-of-ai-credits';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';
import type { ReactNode } from 'react';

async function renderCredits( quota: Partial< StudioAssistantQuota > | null ) {
	const connector = createFakeConnector();
	connector.getStudioAssistantQuota.mockResolvedValue( quota as StudioAssistantQuota | null );
	const queryClient = createTestQueryClient();
	const { result } = renderHook(
		() => ( {
			quota: useStudioAssistantQuota(),
			isOut: useIsOutOfAiCredits(),
		} ),
		{
			wrapper: ( { children }: { children: ReactNode } ) => (
				<AppProviders connector={ connector } queryClient={ queryClient }>
					{ children }
				</AppProviders>
			),
		}
	);
	await waitFor( () => expect( result.current.quota.isSuccess ).toBe( true ) );
	return { result, connector };
}

const blocked = { studioCodeAiHasAccess: false, studioCodeAiAccess: 'blocked' } as const;

describe( 'useIsOutOfAiCredits', () => {
	const spent = { costUsage: 0, costCap: 0, allowanceRemaining: 0, purchasedRemaining: 0 };

	it( 'keeps an exhausted balance through a failed refresh until credits return', async () => {
		const { result, connector } = await renderCredits( spent );
		connector.getStudioAssistantQuota.mockRejectedValueOnce( new Error( 'Offline' ) );
		await act( () => result.current.quota.refetch() );
		await waitFor( () => expect( result.current.quota.isRefetchError ).toBe( true ) );
		expect( result.current.isOut ).toBe( true );

		connector.getStudioAssistantQuota.mockResolvedValue( {
			...result.current.quota.data!,
			purchasedRemaining: 100,
		} );
		await act( () => result.current.quota.refetch() );
		await waitFor( () => expect( result.current.isOut ).toBe( false ) );
	} );

	it.each( [
		[ 'billing is unavailable', { ...spent, purchasedRemaining: undefined } ],
		[ 'free balance unknown', { ...spent, allowanceRemaining: undefined } ],
		[ 'purchased credits remain', { ...spent, purchasedRemaining: 150000 } ],
		[ 'the allowance remains', { ...spent, allowanceRemaining: 960000 } ],
		[ 'the quota is unknown', null ],
		[ 'the server reports no credit pools', { costUsage: 25, costCap: 100 } ],
		[ 'another access gate holds the account', { ...spent, ...blocked } ],
	] )( 'fails open when %s', async ( _, quota ) => {
		expect( ( await renderCredits( quota ) ).result.current.isOut ).toBe( false );
	} );
} );
