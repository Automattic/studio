import { getProvider } from '@studio/providers';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Composer } from '@/features/composer';
import { aiSettings, createFakeConnector, type FakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import type { AiModelId } from '@/data/core';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';

const paidQuota: StudioAssistantQuota = {
	costCap: 1000,
	costUsage: 0,
	allowanceRemaining: 1000,
	purchasedRemaining: 500,
	purchasedAtTopUp: 500,
	hasPaymentMethod: true,
} as StudioAssistantQuota;

const allowanceQuota: StudioAssistantQuota = {
	costCap: 1000,
	costResetDate: undefined,
	studioCodeAiHasAccess: undefined,
	studioCodeAiAccess: undefined,
	costUsage: 400,
	allowanceRemaining: 600,
	purchasedRemaining: 0,
	purchasedAtTopUp: 0,
	emailVerified: true,
	hasPaymentMethod: true,
};

function connectorFor( {
	anthropic = false,
	quota = async () => paidQuota,
}: { anthropic?: boolean; quota?: () => Promise< StudioAssistantQuota | null > } = {} ) {
	return createFakeConnector(
		{},
		{
			getAiSettings: async () =>
				aiSettings( 'wpcom', anthropic ? [ 'wpcom', 'anthropic' ] : [ 'wpcom' ] ),
			getStudioAssistantQuota: quota,
			getStudioAssistantTopUpPricing: async () =>
				( { options: [ { credits: 100000, display: '$10' } ] } ) as never,
		}
	);
}

async function renderPicker( model: AiModelId, connector: FakeConnector, onModelChange = vi.fn() ) {
	const view = renderWithProviders(
		<Composer
			busy={ false }
			model={ model }
			sessionId="test"
			entries={ [] }
			onSend={ vi.fn() }
			onInterrupt={ vi.fn() }
			onModelChange={ onModelChange }
		/>,
		{ connector }
	);
	const trigger = await screen.findByRole( 'button', { name: 'Model' } );
	await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );
	return { ...view, trigger, onModelChange };
}

describe( 'Chat model picker', () => {
	it( 'opens with the current model selected for keyboard navigation', async () => {
		const { trigger } = await renderPicker(
			'claude-opus-5-5',
			connectorFor( { anthropic: true } )
		);
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		const current = await screen.findByRole( 'menuitemradio', { name: /Opus 5.5/ } );
		expect( current ).toBeChecked();
		expect( current ).toHaveTextContent( 'Anthropic' );
	} );

	it( 'shows each model once with pinned models first in saved order', async () => {
		const connector = connectorFor();
		const preferences = await connector.getUserPreferences();
		connector.getUserPreferences.mockResolvedValue( {
			...preferences,
			pinnedModels: [ 'wpcom:strong', 'wpcom:fast' ],
		} );
		const { trigger, onModelChange } = await renderPicker( 'balanced', connector );
		fireEvent.click( trigger );

		const rows = await screen.findAllByRole( 'menuitemradio' );
		expect( rows[ 0 ] ).toHaveTextContent( 'Strong' );
		expect( rows[ 1 ] ).toHaveTextContent( 'Fast' );
		expect( screen.queryByRole( 'menuitemradio', { name: /^Balanced/ } ) ).not.toBeInTheDocument();
		expect( screen.getAllByRole( 'menuitemradio', { name: /^Strong/ } ) ).toHaveLength( 1 );
		expect( screen.queryByRole( 'searchbox', { name: 'Search models' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'menuitemradio', { name: /^Fast/ } ) );
		await waitFor( () => expect( onModelChange ).toHaveBeenCalledWith( 'fast', 'wpcom' ) );
	} );
	it( 'switches between providers that offer the same pinned model', async () => {
		const id = 'claude-sonnet-5-5';
		const providers = [ 'anthropic', 'github-copilot' ] as const;
		const settings = aiSettings( 'anthropic', [ ...providers ] );
		for ( const provider of providers ) {
			settings.accounts[ provider ] = {
				connected: true,
				method: provider === 'anthropic' ? 'api-key' : 'device',
				models: [ { id, label: 'Sonnet 5.5' } ],
			};
		}
		const connector = createFakeConnector(
			{ preferences: { pinnedModels: providers.map( ( provider ) => provider + ':' + id ) } },
			{ getAiSettings: async () => settings }
		);
		const { trigger, onModelChange } = await renderPicker( id, connector );
		fireEvent.click( trigger );
		const copilot = await screen.findByRole( 'menuitemradio', {
			name: /Sonnet 5.5 GitHub Copilot/,
		} );
		expect( screen.getByRole( 'menuitemradio', { name: /Sonnet 5.5 Anthropic/ } ) ).toBeChecked();
		fireEvent.click( copilot );
		expect( onModelChange ).toHaveBeenCalledWith( id, 'github-copilot' );
	} );
	it( 'offers to manage usage only when Anthropic connects with a Claude subscription', async () => {
		const connectedWith = ( method: 'api-key' | 'setup-token' ) => {
			const settings = aiSettings( 'anthropic', [ 'anthropic' ] );
			settings.accounts.anthropic = {
				connected: true,
				...getProvider( 'anthropic' ).account!.describe(
					method === 'api-key'
						? { method, apiKey: 'sk-ant-api03-test' }
						: { method, token: 'sk-ant-oat01-test' }
				),
			};
			return createFakeConnector( {}, { getAiSettings: async () => settings } );
		};
		const subscription = await renderPicker( 'claude-opus-5-5', connectedWith( 'setup-token' ) );
		fireEvent.click( subscription.trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		expect( await screen.findByRole( 'menuitem', { name: /Manage usage/ } ) ).toHaveTextContent(
			'Using Claude plan'
		);
		subscription.unmount();

		const apiKey = await renderPicker( 'claude-opus-5-5', connectedWith( 'api-key' ) );
		fireEvent.click( apiKey.trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		await screen.findByRole( 'menuitemradio', { name: /Opus 5.5/ } );
		expect( screen.queryByRole( 'menuitem', { name: /Manage usage/ } ) ).not.toBeInTheDocument();
	} );

	it( 'offers only the models the connected account can run', async () => {
		const settings = aiSettings( 'github-copilot', [ 'github-copilot' ] );
		settings.accounts[ 'github-copilot' ] = {
			connected: true,
			...getProvider( 'github-copilot' ).account!.describe( {
				method: 'github',
				githubToken: 'gho_1',
				copilotToken: 'copilot',
				copilotTokenExpiresAt: Date.now() + 60_000,
				models: [ 'claude-sonnet-5-5' ],
			} ),
		};
		const { trigger } = await renderPicker(
			'claude-sonnet-5-5',
			createFakeConnector( {}, { getAiSettings: async () => settings } )
		);
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		await screen.findByRole( 'menuitemradio', { name: /Sonnet 5.5/ } );
		expect( screen.queryByRole( 'menuitemradio', { name: /Gemini/ } ) ).not.toBeInTheDocument();
	} );

	it( 'lists the tiers and closes after selection', async () => {
		const { trigger, onModelChange } = await renderPicker( 'balanced', connectorFor() );
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		expect( await screen.findByRole( 'menuitemradio', { name: /^Fast/ } ) ).toBeInTheDocument();
		expect( screen.getByRole( 'menuitemradio', { name: /^Balanced/ } ) ).toBeInTheDocument();
		expect( screen.getByRole( 'menuitemradio', { name: /^Strong/ } ) ).toBeInTheDocument();
		const search = screen.getByRole( 'searchbox', { name: 'Search models' } );
		fireEvent.change( search, { target: { value: 'wpcom:fast' } } );
		expect( screen.getAllByRole( 'menuitemradio' ) ).toHaveLength( 1 );
		fireEvent.keyDown( search, { key: 'Enter' } );
		await waitFor( () => expect( onModelChange ).toHaveBeenCalledWith( 'fast', 'wpcom' ) );
		await waitFor( () => expect( screen.queryByRole( 'menuitemradio' ) ).not.toBeInTheDocument() );
	} );

	it( 'hides unavailable pinned and unpinned models and omits an empty submenu', async () => {
		const connector = connectorFor( {
			quota: async () => ( { ...paidQuota, purchasedRemaining: 0, purchasedAtTopUp: 0 } ),
		} );
		connector.getUserPreferences.mockResolvedValue( {
			...( await connector.getUserPreferences() ),
			pinnedModels: [ 'wpcom:fast', 'wpcom:strong' ],
		} );
		const { trigger } = await renderPicker( 'fast', connector );
		fireEvent.click( trigger );
		expect( await screen.findByRole( 'menuitemradio', { name: /^Fast/ } ) ).toBeVisible();
		expect(
			screen.queryByRole( 'menuitemradio', { name: /Strong|Balanced/ } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'menuitem', { name: 'Other models' } ) ).not.toBeInTheDocument();
	} );

	it( 'shows legacy allowance without offering credit purchases', async () => {
		const { trigger } = await renderPicker(
			'fast',
			connectorFor( {
				quota: async () => ( {
					...allowanceQuota,
					allowanceRemaining: undefined,
					purchasedRemaining: undefined,
				} ),
			} )
		);
		await waitFor( () =>
			expect( trigger ).toHaveAttribute(
				'aria-description',
				'Fast · WordPress.com · 60% of monthly limit left'
			)
		);
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		await screen.findByRole( 'menuitemradio', { name: /^Fast/ } );
		expect(
			screen.queryByRole( 'menuitem', { name: /^Get more credits/ } )
		).not.toBeInTheDocument();
	} );

	it( 'hides stale balance and purchase action on query failure', async () => {
		const { trigger } = await renderPicker(
			'fast',
			connectorFor( {
				quota: async () => {
					throw new Error( 'Usage unavailable' );
				},
			} )
		);
		await waitFor( () =>
			expect( trigger ).toHaveAttribute(
				'aria-description',
				'Fast · WordPress.com · AI usage unavailable'
			)
		);
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		await screen.findByRole( 'menuitemradio', { name: /^Fast/ } );
		expect(
			screen.queryByRole( 'menuitem', { name: /^Get more credits/ } )
		).not.toBeInTheDocument();
	} );

	it( 'opens the credit pack in Usage from the model picker', async () => {
		const { history, connector, trigger } = await renderPicker(
			'fast',
			connectorFor( { quota: async () => allowanceQuota } )
		);
		fireEvent.click( trigger );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		const buy = await screen.findByRole( 'menuitem', { name: /^Get more credits/ } );
		await waitFor( () => expect( buy ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
		fireEvent.click( buy );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=usage' ) );
		expect( history.location.search ).toContain( 'settingsFocus=add-credits' );
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );
} );
