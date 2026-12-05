import { screen, waitFor } from '@testing-library/react';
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
			if ( provider === 'wpcom' ) {
				expect( await screen.findByRole( 'option', { name: /Fast/ } ) ).toHaveTextContent(
					'Quick fixes and questions'
				);
				expect( screen.getByRole( 'option', { name: /Balanced/ } ) ).toHaveAttribute(
					'aria-disabled',
					'true'
				);
				expect( screen.getByRole( 'option', { name: /Strong/ } ) ).toHaveTextContent(
					'Purchased credits required'
				);
			}
			expect( await screen.findByRole( 'option', { name: /^Sonnet 5.5/ } ) ).toBeVisible();
			expect( screen.getByRole( 'option', { name: /^Connect AI providers/ } ) ).toBeVisible();
			await user.keyboard( '{Escape}' );
			if ( provider === 'wpcom' ) {
				expect( await screen.findByRole( 'button', { name: 'Model' } ) ).toHaveAttribute(
					'aria-description',
					expect.stringContaining( '60% of free allowance left' )
				);
			} else {
				expect( screen.getByRole( 'button', { name: 'Model' } ) ).not.toHaveAttribute(
					'aria-description',
					expect.stringContaining( 'free allowance left' )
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
		await user.click( await screen.findByRole( 'option', { name: /^Sonnet 5.5/ } ) );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( connector.setSessionProvider ).not.toHaveBeenCalled();
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveTextContent( 'Sonnet 5.5' )
		);
		expect( screen.getByRole( 'button', { name: 'Model' } ) ).not.toHaveAttribute(
			'aria-description',
			expect.stringContaining( 'free allowance left' )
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
