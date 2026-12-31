import { fireEvent, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { UsagePanel } from './usage-panel';
import type { Connector } from '@/data/core';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';

const NO_BALANCE = 'Credit balance unavailable.';
const MONTHLY = '75% of monthly limit left (resets on August 1, 2026)';
const RESET_DATE = '2026-08-01T12:00:00';
const BALANCES = {
	hasPaymentMethod: true,
	costUsage: 0,
	costCap: 0,
	allowanceRemaining: 960000,
	purchasedRemaining: 0,
};

function setup( {
	quota = null,
	signedIn = true,
	overrides = {},
}: {
	quota?: Partial< StudioAssistantQuota > | null;
	signedIn?: boolean;
	overrides?: Partial< Connector >;
} = {} ) {
	const connector = createFakeConnector( signedIn ? {} : { user: null }, {
		getStudioAssistantQuota: async () => quota as StudioAssistantQuota | null,
		...overrides,
	} );
	return renderWithProviders( <UsagePanel />, { connector } );
}

describe( 'Usage settings', () => {
	it.each< [ string, Partial< StudioAssistantQuota > | null, ( string | RegExp )[], RegExp[] ] >( [
		[ 'an unavailable balance without a quota', null, [ NO_BALANCE ], [ /monthly limit/ ] ],
		[
			'the monthly limit with its reset date',
			{ costUsage: 25, costCap: 100, costResetDate: RESET_DATE },
			[ MONTHLY ],
			[ /in Alpha/, /credits remaining/ ],
		],
		[
			'the monthly limit without a reset date',
			{ costUsage: 25, costCap: 100 },
			[ '75% of monthly limit left' ],
			[ /resets on/ ],
		],
		[
			'an unavailable balance without a cost cap',
			{ costUsage: 0, costCap: 0 },
			[ NO_BALANCE ],
			[],
		],
		[
			'separate balances for both credit pools',
			{
				...BALANCES,
				costUsage: 25,
				costCap: 1500000,
				purchasedRemaining: 150000,
				purchasedAtTopUp: 500000,
			},
			[ '64% left', '960,000 credits remaining', '150,000 credits remaining' ],
			[ /monthly limit/, /in Alpha/, /30% left/ ],
		],
		[
			'the allowance welcome for a never-bought account',
			{ ...BALANCES, costCap: 1500000, allowanceRemaining: 1400000, purchasedAtTopUp: 0 },
			[ '1,400,000 credits remaining', '93% left' ],
			[],
		],
		[
			'exhausted free and purchased balances',
			{
				...BALANCES,
				costUsage: 25,
				costCap: 1500000,
				allowanceRemaining: 0,
				purchasedAtTopUp: 500000,
			},
			[ 'Free allowance', 'Purchased credits' ],
			[],
		],
		[
			'plain known figures when no bar can be drawn',
			{ ...BALANCES, purchasedRemaining: undefined, purchasedAtTopUp: 500000 },
			[ '960,000 credits remaining' ],
			[ /Purchased credits remaining/ ],
		],
		[
			'normal usage when a default-allow policy grants access',
			{
				costUsage: 25,
				costCap: 100,
				costResetDate: RESET_DATE,
				studioCodeAiHasAccess: true,
				studioCodeAiAccess: 'default',
			},
			[ MONTHLY ],
			[],
		],
		[
			'the beta-required copy for an ungranted account that spent this cycle',
			{ costUsage: 3, costCap: 100, studioCodeAiHasAccess: false, studioCodeAiAccess: 'default' },
			[ /Thanks for participating in the Studio Code AI beta/ ],
			[],
		],
	] )( 'shows %s', async ( _name, quota, shown, hidden ) => {
		setup( { quota } );
		for ( const text of shown ) {
			expect( await screen.findByText( text ) ).toBeVisible();
		}
		for ( const text of hidden ) {
			expect( screen.queryByText( text ) ).not.toBeInTheDocument();
		}
	} );

	it.each< [ string, Partial< StudioAssistantQuota >, boolean ] >( [
		[ 'with credit balances and a payment method', BALANCES, true ],
		[
			'with exhausted credits and no saved payment method',
			{ ...BALANCES, allowanceRemaining: 0, hasPaymentMethod: false },
			true,
		],
		[ 'without a payment method', { ...BALANCES, hasPaymentMethod: false }, false ],
		[
			'before credit balances exist',
			{ costUsage: 25, costCap: 100, costResetDate: RESET_DATE },
			false,
		],
	] )( 'shows Add credits only for an account %s', async ( _name, quota, offered ) => {
		setup( { quota } );
		await screen.findAllByText( /credits remaining|monthly limit/ );
		expect( !! screen.queryByRole( 'button', { name: 'Buy credits' } ) ).toBe( offered );
	} );

	it( 'groups credit balances under their provider', async () => {
		setup( { quota: { ...BALANCES, purchasedRemaining: 500, purchasedAtTopUp: 1000 } } );
		expect( await screen.findByText( '960,000 credits remaining' ) ).toBeVisible();
		const purchased = screen.getByRole( 'group', { name: 'WordPress.com AI credits' } );
		expect( within( purchased ).getByText( '500 credits remaining' ) ).toBeVisible();
		expect(
			within( purchased ).getByText(
				/Your one-time free allowance is used before any credits you buy/
			)
		).toBeVisible();
	} );

	it( 'lets a blocked account take precedence over its credit balances', async () => {
		setup( {
			quota: { ...BALANCES, studioCodeAiHasAccess: false, studioCodeAiAccess: 'blocked' },
		} );
		expect(
			await screen.findByText( /Studio Code AI is blocked for this WordPress.com account/ )
		).toBeVisible();
		expect( screen.getByRole( 'link', { name: 'contact WordPress.com support' } ) ).toHaveAttribute(
			'href',
			'https://wordpress.com/support/contact/'
		);
		expect( screen.queryByText( /Free credits remaining/ ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Buy credits' } ) ).not.toBeInTheDocument();
	} );

	it( 'asks an unverified account to verify its email instead of showing 0 credits', async () => {
		const { connector } = setup( {
			quota: {
				...BALANCES,
				emailVerified: false,
				allowanceRemaining: 0,
				purchasedRemaining: 0,
				hasPaymentMethod: false,
			},
		} );
		expect(
			await screen.findByText( 'Verify your WordPress.com email to receive your free AI credits.' )
		).toBeVisible();
		expect( screen.queryByText( 'Free allowance' ) ).not.toBeInTheDocument();
		expect( screen.queryByText( /credits remaining/ ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Buy credits' } ) ).not.toBeInTheDocument();

		connector.getStudioAssistantQuota.mockResolvedValue( {
			...BALANCES,
			emailVerified: true,
			allowanceRemaining: 100000,
			purchasedRemaining: 0,
		} as StudioAssistantQuota );
		fireEvent.click( screen.getByRole( 'button', { name: 'Refresh' } ) );
		expect( await screen.findByText( '100,000 credits remaining' ) ).toBeVisible();
		expect(
			screen.queryByText( 'Verify your WordPress.com email to receive your free AI credits.' )
		).not.toBeInTheDocument();
	} );

	it( 'lets a blocked account take precedence over an unverified email', async () => {
		setup( {
			quota: {
				...BALANCES,
				emailVerified: false,
				allowanceRemaining: 0,
				studioCodeAiHasAccess: false,
				studioCodeAiAccess: 'blocked',
			},
		} );
		expect(
			await screen.findByText( /Studio Code AI is blocked for this WordPress.com account/ )
		).toBeVisible();
		expect(
			screen.queryByText( 'Verify your WordPress.com email to receive your free AI credits.' )
		).not.toBeInTheDocument();
	} );

	it( 'asks an ungranted default account to request beta access', async () => {
		setup( {
			quota: {
				costUsage: 0,
				costCap: 100,
				studioCodeAiHasAccess: false,
				studioCodeAiAccess: 'default',
			},
		} );
		expect(
			await screen.findByText( /Studio Code AI is currently available through limited beta access/ )
		).toBeVisible();
		expect(
			screen.getByRole( 'link', { name: 'wordpress.studio/docs/studio-code' } )
		).toHaveAttribute( 'href', 'https://wordpress.studio/docs/studio-code/' );
		expect(
			screen.queryByText( /is blocked for this WordPress.com account/ )
		).not.toBeInTheDocument();
	} );

	it( 'offers Refresh when the quota cannot be read', async () => {
		const { connector } = setup();
		connector.getStudioAssistantQuota.mockRejectedValueOnce( new Error( 'Unavailable' ) );
		expect( await screen.findByText( 'AI usage is currently unavailable.' ) ).toBeVisible();
		expect( screen.queryByText( NO_BALANCE ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Refresh' } ) );
		expect( await screen.findByText( NO_BALANCE ) ).toBeVisible();
	} );

	it( 'shows the allowance and disabled checkout while the quota loads', async () => {
		const { connector } = setup( {
			overrides: { getStudioAssistantQuota: () => new Promise( () => {} ) },
		} );
		expect(
			await screen.findByRole( 'status', { name: 'Loading AI credit balance…' } )
		).toBeVisible();
		expect( screen.getByRole( 'group', { name: 'WordPress.com AI credits' } ) ).toBeVisible();
		expect( screen.getByText( 'Free allowance' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Buy credits' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( connector.getStudioAssistantTopUpPricing ).not.toHaveBeenCalled();
	} );

	it( 'replaces figures and actions with the offline notice while offline', async () => {
		const online = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		try {
			setup( { quota: { costUsage: 25, costCap: 100, costResetDate: RESET_DATE } } );
			expect( await screen.findByRole( 'status' ) ).toHaveTextContent( "You're offline" );
			expect( screen.getByRole( 'img', { name: 'Unavailable' } ) ).toBeVisible();
			expect( screen.queryByText( /monthly limit/ ) ).not.toBeInTheDocument();
			expect( screen.queryByText( /active preview site/ ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'button', { name: 'Preview site actions' } )
			).not.toBeInTheDocument();
			expect( screen.queryByLabelText( 'WordPress.com account' ) ).not.toBeInTheDocument();
		} finally {
			online.mockRestore();
		}
	} );

	it( 'asks a signed-out user to log in instead of showing figures', async () => {
		const { connector } = setup( { signedIn: false } );
		expect( await screen.findByLabelText( 'WordPress.com account' ) ).toBeVisible();
		expect( screen.getByRole( 'img', { name: 'Unavailable' } ) ).toBeVisible();
		expect( screen.queryByText( NO_BALANCE ) ).not.toBeInTheDocument();
		expect( screen.queryByText( /active preview site/ ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Log in or create account' } ) );
		await waitFor( () =>
			expect( connector.authenticate ).toHaveBeenCalledExactlyOnceWith(
				false,
				'settings',
				expect.objectContaining( { placement: 'settings_usage', account_choice: 'browser' } )
			)
		);
	} );
} );
