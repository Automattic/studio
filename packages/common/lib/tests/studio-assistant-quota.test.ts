import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	canUsePaidAiModels,
	getAiCreditStatus,
	formatCreditPercentage,
	formatAiAccessRequiredNotice,
	formatAiCreditsAddedTitle,
	formatUsageCapNotice,
	getStudioCodeAiAccessState,
	requestStudioAssistantQuota,
	STUDIO_ASSISTANT_QUOTA_OFFLINE,
	studioAssistantQuotaSchema,
} from '@studio/common/lib/studio-assistant-quota';

const baseResponse = {
	cost_usage: 10,
	cost_cap: 100,
	cost_reset_date: '2026-09-01T00:00:00',
};

function parseAccessState( response: Record< string, unknown > ) {
	return getStudioCodeAiAccessState( studioAssistantQuotaSchema.parse( response ) );
}

describe( 'getStudioCodeAiAccessState', () => {
	it( 'is available for a granted user', () => {
		expect(
			parseAccessState( {
				...baseResponse,
				studio_code_ai_has_access: true,
				studio_code_ai_access: 'granted',
			} )
		).toBe( 'available' );
	} );

	it( 'shows the request-access state, not blocked, for an ungranted default user', () => {
		expect(
			parseAccessState( {
				...baseResponse,
				studio_code_ai_has_access: false,
				studio_code_ai_access: 'default',
			} )
		).toBe( 'not-enabled' );
	} );

	it( 'is blocked only for an explicit per-user block', () => {
		expect(
			parseAccessState( {
				...baseResponse,
				studio_code_ai_has_access: false,
				studio_code_ai_access: 'blocked',
			} )
		).toBe( 'blocked' );
	} );

	it( 'gates on has_access first: a default user is available after a default-allow flip', () => {
		expect(
			parseAccessState( {
				...baseResponse,
				studio_code_ai_has_access: true,
				studio_code_ai_access: 'default',
			} )
		).toBe( 'available' );
	} );

	it( 'treats responses from older servers without the fields as available', () => {
		expect( parseAccessState( baseResponse ) ).toBe( 'available' );
	} );
} );

describe( 'studioAssistantQuotaSchema per-pool balances', () => {
	it( 'parses the remaining balance per pool when present', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			allowance_remaining: 960000,
			purchased_remaining: 150000,
		} );
		expect( quota.allowanceRemaining ).toBe( 960000 );
		expect( quota.purchasedRemaining ).toBe( 150000 );
	} );

	it( 'keeps zero balances distinct from absent fields', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			allowance_remaining: 0,
			purchased_remaining: 0,
		} );
		expect( quota.allowanceRemaining ).toBe( 0 );
		expect( quota.purchasedRemaining ).toBe( 0 );
	} );

	it( 'leaves the balances undefined when the server omits them (feature off)', () => {
		const quota = studioAssistantQuotaSchema.parse( baseResponse );
		expect( quota.allowanceRemaining ).toBeUndefined();
		expect( quota.purchasedRemaining ).toBeUndefined();
	} );

	it( 'reads an unreachable-billing null balance as unknown, not zero', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			allowance_remaining: 960000,
			purchased_remaining: null,
		} );
		expect( quota.purchasedRemaining ).toBeUndefined();
		// The rest of the quota still parses — the access gates read from it.
		expect( quota.allowanceRemaining ).toBe( 960000 );
	} );
} );

describe( 'studioAssistantQuotaSchema purchased pool size', () => {
	it( 'parses the pool size the purchased balance is measured against', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			purchased_remaining: 150000,
			purchased_at_top_up: 500000,
		} );
		expect( quota.purchasedAtTopUp ).toBe( 500000 );
	} );

	it( 'is undefined on servers that do not report it', () => {
		expect( studioAssistantQuotaSchema.parse( baseResponse ).purchasedAtTopUp ).toBeUndefined();
	} );

	it( 'keeps a never-bought zero, so callers can tell it from a missing field', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			purchased_remaining: 0,
			purchased_at_top_up: 0,
		} );
		expect( quota.purchasedAtTopUp ).toBe( 0 );
	} );

	it( 'can be smaller than an earlier top-up: it is the last pool, not a lifetime total', () => {
		const quota = studioAssistantQuotaSchema.parse( {
			...baseResponse,
			purchased_remaining: 20000,
			purchased_at_top_up: 120000,
		} );
		// 20,000 left of the 120,000 the pool held at the last top-up.
		expect( quota.purchasedRemaining ).toBe( 20000 );
		expect( quota.purchasedAtTopUp ).toBe( 120000 );
	} );
} );

describe( 'studioAssistantQuotaSchema reset date', () => {
	it( 'parses a response without a reset date, leaving it undefined', () => {
		const quota = studioAssistantQuotaSchema.parse( { cost_usage: 10, cost_cap: 100 } );
		expect( quota.costResetDate ).toBeUndefined();
		expect( quota.costUsage ).toBe( 10 );
		expect( quota.costCap ).toBe( 100 );
	} );

	it( 'falls back to the try-again cap notice without a reset date', () => {
		expect( formatUsageCapNotice( undefined, 'en-US' ) ).toBe(
			'You’ve reached your monthly AI usage limit. Try again later.'
		);
	} );
} );

describe( 'canUsePaidAiModels', () => {
	const free = 'person@example.com';

	it( 'stays locked for an account that never bought credits', () => {
		expect( canUsePaidAiModels( { purchasedRemaining: 0, purchasedAtTopUp: 0 }, free ) ).toBe(
			false
		);
		expect( canUsePaidAiModels( null, free ) ).toBe( false );
	} );

	it( 'unlocks while purchased credits remain', () => {
		expect(
			canUsePaidAiModels( { purchasedRemaining: 1000, purchasedAtTopUp: undefined }, free )
		).toBe( true );
	} );

	it( 'stays unlocked once a purchased pool is spent', () => {
		expect( canUsePaidAiModels( { purchasedRemaining: 0, purchasedAtTopUp: 500000 }, free ) ).toBe(
			true
		);
	} );

	it( 'stays unlocked when billing is unreachable for a past buyer', () => {
		expect(
			canUsePaidAiModels( { purchasedRemaining: undefined, purchasedAtTopUp: 500000 }, free )
		).toBe( true );
	} );

	it( 'exempts Automatticians', () => {
		expect(
			canUsePaidAiModels( { purchasedRemaining: 0, purchasedAtTopUp: 0 }, 'person@automattic.com' )
		).toBe( true );
	} );
} );

describe( 'formatAiAccessRequiredNotice', () => {
	it( 'tells accounts with spend this billing cycle that beta access is now required', () => {
		expect( formatAiAccessRequiredNotice( { costUsage: 3 } ) ).toBe(
			'Thanks for participating in the Studio Code AI beta. Access is now limited. Learn more at <learnMoreLink>wordpress.studio/docs/studio-code</learnMoreLink>.'
		);
	} );

	it( 'falls back to the generic beta copy without spend or without a quota', () => {
		const genericNotice =
			'Studio Code AI is currently available through limited beta access. Learn more at <learnMoreLink>wordpress.studio/docs/studio-code</learnMoreLink>.';
		expect( formatAiAccessRequiredNotice( { costUsage: 0 } ) ).toBe( genericNotice );
		expect( formatAiAccessRequiredNotice( undefined ) ).toBe( genericNotice );
		expect( formatAiAccessRequiredNotice( null ) ).toBe( genericNotice );
	} );
} );

describe( 'getAiCreditStatus', () => {
	const free = {
		costCap: 1000,
		allowanceRemaining: 100,
		purchasedRemaining: 0,
		purchasedAtTopUp: 0,
	};
	it.each( [
		[ free, 'low' ],
		[ { ...free, allowanceRemaining: 101 }, 'available' ],
		[ { ...free, allowanceRemaining: 0 }, 'empty' ],
		[
			{ ...free, allowanceRemaining: 1, purchasedRemaining: 50, purchasedAtTopUp: 1000 },
			'available',
		],
		[ { ...free, allowanceRemaining: 0, purchasedRemaining: 50, purchasedAtTopUp: 1000 }, 'low' ],
		[ { ...free, purchasedRemaining: undefined }, 'unknown' ],
		[
			{ ...free, allowanceRemaining: 0, purchasedRemaining: 100, purchasedAtTopUp: undefined },
			'unknown',
		],
	] as const )( 'reads %j as %s', ( quota, state ) => {
		expect( getAiCreditStatus( quota ).state ).toBe( state );
	} );
	it( 'keeps a small positive balance distinct from zero', () => {
		expect( formatCreditPercentage( 0.000001, 'en' ) ).toBe( 'Less than 1%' );
	} );
} );

describe( 'formatAiCreditsAddedTitle', () => {
	it( 'formats the added credits for the locale', () => {
		expect( formatAiCreditsAddedTitle( 500000, 'en' ) ).toBe( '500,000 AI credits added' );
		expect( formatAiCreditsAddedTitle( 500000, 'de' ) ).toBe( '500.000 AI credits added' );
	} );
} );

describe( 'requestStudioAssistantQuota', () => {
	afterEach( () => {
		vi.unstubAllGlobals();
	} );

	it( 'tells a lost connection apart from a failed lookup', async () => {
		vi.stubGlobal( 'fetch', vi.fn().mockRejectedValue( new TypeError( 'fetch failed' ) ) );
		await expect( requestStudioAssistantQuota( 'token' ) ).rejects.toThrow(
			STUDIO_ASSISTANT_QUOTA_OFFLINE
		);

		vi.stubGlobal( 'fetch', vi.fn().mockResolvedValue( new Response( '', { status: 500 } ) ) );
		await expect( requestStudioAssistantQuota( 'token' ) ).rejects.not.toThrow(
			STUDIO_ASSISTANT_QUOTA_OFFLINE
		);
	} );
} );
