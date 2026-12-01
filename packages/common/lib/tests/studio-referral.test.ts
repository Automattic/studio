import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestStudioReferral, STUDIO_REFERRAL_URL } from '@studio/common/lib/studio-referral';

// The shape `GET /wpcom/v2/studio-app/referral` returns.
const response = {
	invite_url: 'https://wordpress.com/studio/invite/abc123/',
	reward_amount: 50000,
	max_rewards: 20,
	joined: 2,
	pending: 1,
	rewarded: 1,
	earned: 50000,
};

describe( 'requestStudioReferral', () => {
	afterEach( () => vi.unstubAllGlobals() );

	it( 'reads the invite link and its counts with the account token', async () => {
		const fetch = vi.fn( async () => new Response( JSON.stringify( response ) ) );
		vi.stubGlobal( 'fetch', fetch );

		await expect( requestStudioReferral( 'token' ) ).resolves.toEqual( {
			inviteUrl: response.invite_url,
			rewardAmount: 50000,
			maxRewards: 20,
			joined: 2,
			pending: 1,
			rewarded: 1,
			earned: 50000,
		} );
		expect( fetch ).toHaveBeenCalledWith( STUDIO_REFERRAL_URL, {
			headers: { Authorization: 'Bearer token' },
		} );
	} );

	it( 'rejects an error response', async () => {
		vi.stubGlobal( 'fetch', async () => new Response( '{}', { status: 401 } ) );

		await expect( requestStudioReferral( 'token' ) ).rejects.toThrow( '401' );
	} );
} );
