import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { aiSettings, createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Connector } from '@/data/core';
import type { AiSettings } from '@studio/common/lib/ai-settings';

const site = makeSite( { id: 'one', name: 'My site', path: '/sites/my-site' } );

const withKey = ( provider: AiSettings[ 'provider' ] ): Partial< Connector > => ( {
	getAiSettings: async () => aiSettings( provider, [ 'wpcom', 'anthropic' ] ),
} );

beforeEach( () => {
	localStorage.clear();
} );

describe( 'Conversation usage and model picker', () => {
	it.each( [ { providers: [ 'wpcom' ] }, { providers: [ 'wpcom', 'anthropic' ] } ] as const )(
		'opens Models settings from Other models with $providers connected',
		async ( { providers } ) => {
			const connector = createFakeConnector(
				{ sites: [ site ] },
				{
					getAiSettings: async () => aiSettings( 'wpcom', [ ...providers ] ),
				}
			);
			const { user } = renderApp( { connector, path: '/sites/one/new' } );
			await user.click( await screen.findByRole( 'button', { name: 'Model' } ) );
			const main = within( await screen.findByRole( 'menu', { name: 'Choose a model' } ) );
			expect( main.queryByRole( 'menuitem', { name: 'Manage models…' } ) ).not.toBeInTheDocument();
			expect(
				main.queryByRole( 'menuitem', { name: 'Connect providers' } )
			).not.toBeInTheDocument();
			( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
			await user.keyboard( '{ArrowRight}' );
			const catalog = within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
			const manageModels = catalog.getByRole( 'menuitem', { name: 'Manage models…' } );
			expect( catalog.getAllByRole( 'menuitem' ).slice( -2 ) ).toEqual( [
				catalog.getByRole( 'menuitem', { name: 'Connect providers' } ),
				manageModels,
			] );
			await user.click( manageModels );
			expect( await screen.findByRole( 'tabpanel', { name: 'Models' } ) ).toBeVisible();
		}
	);

	it.each( [ 'wpcom', 'anthropic' ] as const )(
		'shows credits for the effective provider with a saved key: %s',
		async ( provider ) => {
			const connector = createFakeConnector(
				{ sites: [ site ] },
				{
					...withKey( provider ),
					getStudioAssistantQuota: async () => ( {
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
					} ),
				}
			);
			const { user } = renderApp( { connector, path: '/sites/one/new' } );
			await screen.findByRole( 'button', { name: 'Site menu' } );
			await user.click( await screen.findByRole( 'button', { name: 'Model' } ) );
			expect(
				screen.queryByRole( 'menuitem', { name: 'Connect providers' } )
			).not.toBeInTheDocument();
			( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
			await user.keyboard( '{ArrowRight}' );
			await screen.findByRole( 'searchbox', { name: 'Search models' } );
			if ( provider === 'wpcom' ) {
				expect( await screen.findByRole( 'menuitemradio', { name: /Fast/ } ) ).toBeChecked();
				for ( const name of [ /^Balanced/, /^Strong/ ] ) {
					expect( screen.getByRole( 'menuitemradio', { name } ) ).toHaveAccessibleDescription(
						'Needs credits'
					);
				}
			}
			expect( await screen.findByRole( 'menuitemradio', { name: /^Sonnet 5.5/ } ) ).toBeVisible();
			expect( screen.getByRole( 'menuitem', { name: /^Connect providers/ } ) ).toBeVisible();
			await user.keyboard( '{Escape}' );
			if ( provider === 'wpcom' ) {
				expect( await screen.findByRole( 'button', { name: 'Model' } ) ).toHaveAttribute(
					'aria-description',
					expect.stringContaining( '60% free left' )
				);
			} else {
				expect( screen.getByRole( 'button', { name: 'Model' } ) ).not.toHaveAttribute(
					'aria-description',
					expect.stringContaining( 'free left' )
				);
			}
			expect( screen.queryByRole( 'combobox', { name: 'AI provider' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'selects the personal-key model and its provider from one footer picker', async () => {
		const connector = createFakeConnector( { sites: [ site ] }, withKey( 'wpcom' ) );
		const { user } = renderApp( { connector, path: '/sites/one/new' } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		await user.click( await screen.findByRole( 'button', { name: 'Model' } ) );
		( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) ).focus();
		await user.keyboard( '{ArrowRight}' );
		await user.click( await screen.findByRole( 'menuitemradio', { name: /^Sonnet 5.5/ } ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( connector.setSessionProvider ).not.toHaveBeenCalled();
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveTextContent( 'Sonnet 5.5' )
		);
		expect( screen.getByRole( 'button', { name: 'Model' } ) ).not.toHaveAttribute(
			'aria-description',
			expect.stringContaining( 'free left' )
		);
		await user.type(
			screen.getByRole( 'combobox', { name: 'Message WordPress Studio' } ),
			'Help me plan'
		);
		await user.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( connector.setSessionProvider ).toHaveBeenCalledWith(
				expect.any( String ),
				'anthropic',
				'claude-sonnet-5-5'
			)
		);
		expect( connector.createSession ).toHaveBeenCalledTimes( 1 );
	} );
} );

it( 'opens the provider connection flow when all available models are pinned', async () => {
	const connector = createFakeConnector(
		{ sites: [ site ] },
		{ getAiSettings: async () => aiSettings( 'wpcom', [ 'wpcom' ] ) }
	);
	const prefs = await connector.getUserPreferences();
	connector.getUserPreferences.mockResolvedValue( {
		...prefs,
		pinnedModels: [ 'wpcom:fast', 'wpcom:balanced', 'wpcom:strong' ],
	} );
	const { user } = renderApp( { connector, path: '/sites/one/new' } );
	await user.click( await screen.findByRole( 'button', { name: 'Model' } ) );
	( await screen.findByRole( 'menuitem', { name: 'Other models' } ) ).focus();
	await user.keyboard( '{ArrowRight}' );
	const catalog = within( await screen.findByRole( 'menu', { name: 'Other models' } ) );
	expect( catalog.getByRole( 'menuitem', { name: 'Manage models…' } ) ).toBeVisible();
	catalog.getByRole( 'menuitem', { name: 'Connect providers' } ).focus();
	await user.keyboard( '{ArrowRight}' );
	const provider = await screen.findByRole( 'menuitem', { name: 'Anthropic' } );
	expect( screen.queryByRole( 'searchbox', { name: 'Search models' } ) ).not.toBeInTheDocument();
	await user.click( provider );
	expect( await screen.findByRole( 'dialog', { name: 'Connect to Anthropic' } ) ).toBeVisible();
} );
