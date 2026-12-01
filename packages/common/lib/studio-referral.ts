import { z } from 'zod';

export const STUDIO_REFERRAL_URL = 'https://public-api.wordpress.com/wpcom/v2/studio-app/referral';

// The signed-in account's invite link and what it has earned (STU-2753). Amounts are in the
// 1/10000 USD units the AI quota uses.
export const studioReferralSchema = z
	.object( {
		invite_url: z.string().url(),
		reward_amount: z.number(),
		max_rewards: z.number(),
		joined: z.number(),
		pending: z.number(),
		rewarded: z.number(),
		earned: z.number(),
	} )
	.transform( ( data ) => ( {
		inviteUrl: data.invite_url,
		rewardAmount: data.reward_amount,
		maxRewards: data.max_rewards,
		joined: data.joined,
		pending: data.pending,
		rewarded: data.rewarded,
		earned: data.earned,
	} ) );

export type StudioReferral = z.infer< typeof studioReferralSchema >;

/**
 * Fetch the account's invite link. Rejects when WordPress.com can't be reached or answers with
 * an error, so the invite dialog can offer a retry.
 */
export async function requestStudioReferral( accessToken: string ): Promise< StudioReferral > {
	const response = await fetch( STUDIO_REFERRAL_URL, {
		headers: { Authorization: `Bearer ${ accessToken }` },
	} );
	if ( ! response.ok ) {
		throw new Error( `Failed to fetch the Studio invite link: ${ response.status }` );
	}
	return studioReferralSchema.parse( await response.json() );
}
