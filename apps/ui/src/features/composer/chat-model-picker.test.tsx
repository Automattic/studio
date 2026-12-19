import { getProvider } from '@studio/providers';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Composer } from '@/features/composer';
import {
	aiSettings,
	createFakeConnector,
	makeSite,
	type FakeConnector,
} from '@/test/fake-connector';
import { renderApp, renderWithProviders } from '@/test/render';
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
				anthropic
					? aiSettings( 'anthropic', [ 'anthropic', 'wpcom' ] )
					: aiSettings( 'wpcom', [ 'wpcom' ] ),
			getStudioAssistantQuota: quota,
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
	if ( connector.state.user ) {
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );
	}
	return { ...view, trigger, onModelChange };
}

describe( 'Chat model picker', () => {
	it( 'opens with the current model selected for keyboard navigation', async () => {
		const { trigger } = await renderPicker(
			'claude-opus-5-5',
			connectorFor( { anthropic: true } )
		);
		fireEvent.click( trigger );
		const current = await screen.findByRole( 'menuitemradio', { name: /Opus 5.5/ } );
		expect( current ).toBeChecked();
	} );

	it( 'opens the WordPress.com account page directly from the provider menu', async () => {
		const connector = createFakeConnector(
			{ user: null },
			{
				getAiSettings: async () => aiSettings( 'anthropic', [ 'anthropic' ] ),
				getStudioAssistantQuota: async () => paidQuota,
			}
		);
		const { trigger, user } = await renderPicker( 'claude-opus-5-5', connector );
		await user.click( trigger );
		( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		( await screen.findByRole( 'menuitem', { name: 'Connect providers' } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		const providers = within( await screen.findByRole( 'menu', { name: 'Connect providers' } ) );
		await user.click( providers.getByRole( 'menuitem', { name: 'WordPress.com' } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				false,
				'assistant_tab',
				expect.objectContaining( { account_choice: 'browser' } )
			)
		);
		expect(
			screen.queryByRole( 'dialog', { name: 'Do more with WordPress' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows an unpinned model after the saved pins only while it is active', async () => {
		const pinnedModels = [ 'wpcom:strong', 'wpcom:balanced' ];
		const connector = createFakeConnector(
			{ sites: [ makeSite( { id: 'one' } ) ], preferences: { pinnedModels } },
			{ getStudioAssistantQuota: async () => paidQuota }
		);
		const { user } = renderApp( { connector, path: '/sites/one/new' } );
		const trigger = await screen.findByRole( 'button', { name: 'Model' } );
		const openOtherModels = async () => {
			( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
			await user.keyboard( '{ArrowRight}' );
			return within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
		};
		await user.click( trigger );
		const other = await openOtherModels();
		expect( other.getAllByRole( 'menuitemradio' ) ).toHaveLength( 1 );
		expect( other.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		await user.click( other.getByRole( 'menuitemradio', { name: /^Fast/, checked: false } ) );

		await user.click( trigger );
		const rows = await screen.findAllByRole( 'menuitemradio' );
		expect( rows.map( ( row ) => row.textContent ) ).toEqual( [ 'Strong', 'Balanced', 'Fast' ] );
		expect( screen.getAllByRole( 'menuitemradio', { checked: true } ) ).toEqual( [ rows[ 2 ] ] );
		expect( screen.getByRole( 'menuitem', { name: 'Other models' } ) ).toBeVisible();
		await user.click( screen.getByRole( 'menuitemradio', { name: 'Balanced' } ) );

		await user.click( trigger );
		expect( await screen.findByRole( 'menuitemradio', { name: 'Balanced' } ) ).toBeChecked();
		expect( screen.queryByRole( 'menuitemradio', { name: /^Fast/ } ) ).not.toBeInTheDocument();
		const reopened = await openOtherModels();
		expect( reopened.getAllByRole( 'menuitemradio' ) ).toEqual( [
			reopened.getByRole( 'menuitemradio', { name: /^Fast/, checked: false } ),
		] );
		expect( ( await connector.getUserPreferences() ).pinnedModels ).toEqual( pinnedModels );
	} );

	it( 'pins and unpins with the keyboard while keeping the same model active', async () => {
		const connector = connectorFor();
		const { trigger, user, onModelChange } = await renderPicker( 'balanced', connector );
		await user.click( trigger );
		const main = within( await screen.findByRole( 'menu', { name: 'Choose a model' } ) );
		const other = main.getByRole( 'menuitem', { name: 'Other models' } );
		other.focus();
		await user.keyboard( '{ArrowRight}' );
		const catalog = within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
		catalog.getByRole( 'menuitemradio', { name: /^Fast/ } ).focus();
		await user.keyboard( '{ArrowDown}' );
		expect( catalog.getByRole( 'menuitemcheckbox', { name: 'Pin Fast' } ) ).toHaveFocus();
		await user.keyboard( '{Enter}' );
		const unpin = await main.findByRole( 'menuitemcheckbox', {
			name: 'Unpin Fast',
			checked: true,
		} );
		expect( catalog.queryByRole( 'menuitemradio', { name: /^Fast/ } ) ).not.toBeInTheDocument();
		await waitFor( () =>
			expect( catalog.getByRole( 'menuitemradio', { name: /^Strong/ } ) ).toHaveFocus()
		);
		await user.keyboard( '{Escape}' );
		await user.click( unpin );
		await waitFor( () =>
			expect( main.queryByRole( 'menuitemradio', { name: 'Fast' } ) ).not.toBeInTheDocument()
		);
		const current = main.getByRole( 'menuitemradio', { name: 'Balanced', checked: true } );
		await waitFor( () => expect( current ).toHaveFocus() );
		await user.click( main.getByRole( 'menuitemcheckbox', { name: 'Pin Balanced' } ) );
		await user.click( await main.findByRole( 'menuitemcheckbox', { name: 'Unpin Balanced' } ) );
		await main.findByRole( 'menuitemcheckbox', { name: 'Pin Balanced' } );
		expect( current ).toBeChecked();
		expect( onModelChange ).not.toHaveBeenCalled();
		expect( ( await connector.getUserPreferences() ).pinnedModels ).toEqual( [] );
	} );

	it( 'keeps model settings available after the last model is pinned', async () => {
		const connector = createFakeConnector(
			{ preferences: { pinnedModels: [ 'wpcom:fast' ] } },
			{ getStudioAssistantQuota: async () => paidQuota }
		);
		const { trigger, user } = await renderPicker( 'balanced', connector );
		await user.click( trigger );
		( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		await user.click( await screen.findByRole( 'menuitemcheckbox', { name: 'Pin Strong' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'menuitem', { name: 'Manage models…' } ) ).toHaveFocus()
		);
		await user.keyboard( '{Escape}' );
		await user.click( await screen.findByRole( 'menuitemcheckbox', { name: 'Unpin Fast' } ) );
		( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		expect( screen.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'menuitemradio', { name: /^Fast/ } ) ).toBeVisible();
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
			name: 'Sonnet 5.5',
			checked: false,
		} );
		expect( copilot ).toHaveAttribute( 'aria-description', 'GitHub Copilot' );
		expect(
			screen.getByRole( 'menuitemradio', { name: 'Sonnet 5.5', checked: true } )
		).toHaveAttribute( 'aria-description', 'Anthropic' );
		fireEvent.click( copilot );
		expect( onModelChange ).toHaveBeenCalledWith( id, 'github-copilot' );
	} );

	it( 'leaves another provider’s copy unchecked when the chat model was disabled', async () => {
		const id = 'claude-sonnet-5-5';
		const settings = aiSettings( 'anthropic', [ 'anthropic', 'github-copilot' ] );
		settings.accounts.anthropic = {
			connected: true,
			method: 'api-key',
			models: [ { id: 'claude-opus-5-5' } ],
		};
		const connector = createFakeConnector(
			{ preferences: { pinnedModels: [ 'github-copilot:' + id ] } },
			{ getAiSettings: async () => settings }
		);
		const { trigger, onModelChange } = await renderPicker( id, connector );
		expect( trigger ).toHaveAttribute( 'aria-description', expect.stringContaining( 'Anthropic' ) );
		fireEvent.click( trigger );
		const copilot = await screen.findByRole( 'menuitemradio', { name: 'Sonnet 5.5' } );
		expect( copilot ).not.toBeChecked();
		fireEvent.click( copilot );
		expect( onModelChange ).toHaveBeenCalledWith( id, 'github-copilot' );
	} );

	it( 'identifies the Claude subscription in the model button details', async () => {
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
		await screen.findByRole( 'menuitemradio', { name: /Opus 5.5/ } );
		expect( subscription.trigger ).toHaveAttribute(
			'aria-description',
			expect.stringContaining( 'Using Claude plan' )
		);
		expect( screen.queryByRole( 'menuitem', { name: /Manage usage/ } ) ).not.toBeInTheDocument();
		subscription.unmount();

		const apiKey = await renderPicker( 'claude-opus-5-5', connectedWith( 'api-key' ) );
		fireEvent.click( apiKey.trigger );
		await screen.findByRole( 'menuitemradio', { name: /Opus 5.5/ } );
		expect( apiKey.trigger ).not.toHaveAttribute(
			'aria-description',
			expect.stringContaining( 'Using Claude plan' )
		);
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
		await screen.findByRole( 'menuitemradio', { name: /Sonnet 5.5/ } );
		expect( screen.queryByRole( 'menuitemradio', { name: /Gemini/ } ) ).not.toBeInTheDocument();
	} );

	it( 'lists the tiers and closes after selection', async () => {
		const { trigger, onModelChange } = await renderPicker( 'balanced', connectorFor() );
		fireEvent.click( trigger );
		expect( await screen.findByRole( 'menuitemradio', { name: /^Balanced/ } ) ).toBeChecked();
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Other models' } ) );
		const other = within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
		expect( other.getByRole( 'menuitemradio', { name: 'Fast' } ) ).toBeVisible();
		expect( other.getByRole( 'menuitemradio', { name: 'Strong' } ) ).toBeVisible();
		expect( other.queryByRole( 'menuitemradio', { name: /^Balanced/ } ) ).not.toBeInTheDocument();
		expect( other.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		fireEvent.click( other.getByRole( 'menuitemradio', { name: /^Fast/ } ) );
		await waitFor( () => expect( onModelChange ).toHaveBeenCalledWith( 'fast', 'wpcom' ) );
		await waitFor( () => expect( screen.queryByRole( 'menuitemradio' ) ).not.toBeInTheDocument() );
	} );

	it( 'keeps search available when pinning leaves five models in Other models', async () => {
		const settings = aiSettings( 'wpcom', [ 'wpcom', 'anthropic' ] );
		settings.accounts.anthropic = {
			connected: true,
			method: 'api-key',
			models: [
				{ id: 'claude-opus-5-5' },
				{ id: 'claude-sonnet-5-5' },
				{ id: 'claude-fable-5-2' },
				{ id: 'claude-haiku-5-5' },
			],
		};
		const connector = createFakeConnector(
			{},
			{
				getAiSettings: async () => settings,
				getStudioAssistantQuota: async () => paidQuota,
			}
		);
		const { trigger, user } = await renderPicker( 'balanced', connector );
		await user.click( trigger );
		( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		const other = within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
		expect( other.getAllByRole( 'menuitemradio' ) ).toHaveLength( 6 );
		await user.type( other.getByRole( 'searchbox', { name: 'Search models' } ), 'wpcom:fast' );
		expect( other.getAllByRole( 'menuitemradio' ) ).toHaveLength( 1 );
		await user.click( other.getByRole( 'menuitemcheckbox', { name: 'Pin Fast' } ) );
		await waitFor( () => expect( other.queryAllByRole( 'menuitemradio' ) ).toHaveLength( 0 ) );
		const search = other.getByRole( 'searchbox', { name: 'Search models' } );
		expect( search ).toHaveValue( 'wpcom:fast' );
		await user.click( other.getByRole( 'button', { name: 'Clear search' } ) );
		expect( search ).toHaveValue( '' );
		expect( other.getAllByRole( 'menuitemradio' ) ).toHaveLength( 5 );
	} );

	it( 'lists models that need credits as locked', async () => {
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
			screen.getByRole( 'menuitemradio', { name: /^Fast/ } )
		).not.toHaveAccessibleDescription( 'Needs credits' );
		const strong = screen.getByRole( 'menuitemradio', { name: /^Strong/ } );
		expect( strong ).toHaveAccessibleDescription( 'Needs credits' );
		expect( strong ).toHaveTextContent( 'Needs credits' );
		expect( strong ).toBeVisible();
	} );

	it( 'shows the legacy monthly allowance on the trigger', async () => {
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
	} );

	it( 'hides the stale balance on query failure', async () => {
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
	} );

	it( 'keeps credit purchases out of the model menu for eligible accounts', async () => {
		const { trigger } = await renderPicker( 'balanced', connectorFor() );
		fireEvent.click( trigger );
		await screen.findByRole( 'menuitemradio', { name: /^Balanced/ } );
		expect(
			screen.queryByRole( 'menuitem', { name: /^(Add credits|Get more credits)/ } )
		).not.toBeInTheDocument();
	} );
} );
