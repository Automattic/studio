import { studioAssistantQuotaSchema } from '@studio/common/lib/studio-assistant-quota';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppMessageCards } from './index';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';

import type { StudioAssistantTopUpPricing } from '@studio/common/lib/studio-assistant-top-up-pricing';

async function setup( pricing: StudioAssistantTopUpPricing | null ) {
	const connector = createFakeConnector(
		{},
		{
			getStudioAssistantQuota: async () =>
				studioAssistantQuotaSchema.parse( {
					cost_usage: 0,
					cost_cap: 1000000,
					allowance_remaining: 150000,
				} ),
			getStudioAssistantTopUpPricing: async () => pricing,
		}
	);
	renderWithProviders( <AppMessageCards />, { connector } );
	await waitFor( () => expect( connector.getStudioAssistantTopUpPricing ).toHaveBeenCalled() );
	return { connector, button: await screen.findByRole( 'button', { name: 'Add credits' } ) };
}

describe( 'credit purchase notification', () => {
	it( 'opens the amount picker when pricing is available', async () => {
		const { button, connector } = await setup( {
			options: [ { credits: 100000, display: '$7.50' } ],
		} );
		fireEvent.click( button );
		expect( await screen.findByRole( 'dialog', { name: 'Add AI credits' } ) ).toBeVisible();
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'lets WordPress.com offer amounts when local pricing is unavailable', async () => {
		const { button, connector } = await setup( null );
		fireEvent.click( button );
		await waitFor( () => expect( connector.openExternalUrl ).toHaveBeenCalledOnce() );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );
} );
