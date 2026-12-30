import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { isAutomatticianEmail } from './automattician';

export const STUDIO_ASSISTANT_QUOTA_URL =
	'https://public-api.wordpress.com/wpcom/v2/studio-app/ai-assistant/quota';

export const ADD_PAYMENT_METHOD_URL = 'https://my.wordpress.com/me/billing/payment-methods/add';

export const WPCOM_SUPPORT_CONTACT_URL = 'https://wordpress.com/support/contact/';

// Deeplink host checkout returns to once the top-up completes or is cancelled,
// handled by `ai-credits-purchased` in the desktop deeplink router. Checkout
// builds the full `wp-studio://` URL itself, so only the host travels in the
// `studioReturnTo` parameter.
export const AI_CREDITS_PURCHASED_RETURN_TO = 'ai-credits-purchased';

// Checkout wants a site id alongside the return destination, but a credits
// top-up isn't tied to a site — this placeholder satisfies the parameter
// without pointing anywhere.
const CHECKOUT_PLACEHOLDER_SITE_ID = 'b4b08783-91cd-4aa1-b2ee-28575c26a762';

// WordPress.com's Studio-branded checkout for a Studio Code AI credits top-up
// (STU-2299). The `:-q-<n>` suffix is checkout's quantity syntax, in the same
// 1/10000 USD units the quota reports — 100000 is the $10 top-up.
const ADD_AI_CREDITS_CHECKOUT_URL = 'https://wordpress.com/checkout/studio/studio-code-ai-credits';

// Quantity used wherever a surface offers a single top-up rather than the
// priced options from `/top-up-pricing` (STU-2326).
export const DEFAULT_AI_CREDITS_TOP_UP = 100000;

// Bare by default: checkout stays on WordPress.com when it's done.
export const ADD_AI_CREDITS_URL = `${ ADD_AI_CREDITS_CHECKOUT_URL }:-q-${ DEFAULT_AI_CREDITS_TOP_UP }`;

/**
 * Checkout URL for the surface the user is buying from. Only the desktop app
 * registers the `wp-studio://` scheme, so only it may ask checkout to send the
 * user back — the CLI has nothing to return to (see the OAuth flow, which uses
 * a copy/paste page there for the same reason), and pointing a plain browser
 * at an unopenable scheme is worse than leaving the user on WordPress.com.
 * Everywhere else gets the bare URL, down to the return-only site id.
 */
export function getAddAiCreditsUrl( {
	returnsToDesktop,
	credits = DEFAULT_AI_CREDITS_TOP_UP,
}: {
	returnsToDesktop: boolean;
	credits?: number;
} ): string {
	const url = `${ ADD_AI_CREDITS_CHECKOUT_URL }:-q-${ credits }`;
	if ( ! returnsToDesktop ) {
		return url;
	}
	return (
		`${ url }?studioSiteId=${ CHECKOUT_PLACEHOLDER_SITE_ID }` +
		`&studioReturnTo=${ AI_CREDITS_PURCHASED_RETURN_TO }`
	);
}

export const studioAssistantQuotaSchema = z
	.object( {
		cost_usage: z.number(),
		cost_cap: z.number(),
		// Optional on purpose: the monthly reset is being retired server-side and
		// the field is currently a hardcoded stand-in, so it can disappear from the
		// response at any time. Every surface must read it as "reset date unknown"
		// and drop the reset sentence rather than break.
		cost_reset_date: z.string().optional(),
		// Entitlement gates (STU-2174); older servers omit both fields. Default to
		// true so a stale server never locks the UI — the proxy still enforces.
		email_verified: z.boolean().optional(),
		has_payment_method: z.boolean().optional(),
		// Semi-open beta access (STU-2146); older servers omit the fields.
		// `studio_code_ai_has_access` is the policy outcome the AI proxy
		// enforces; `studio_code_ai_access` is the raw per-user decision
		// ("granted" | "blocked" | "default" — kept as a plain string so new
		// server-side values never fail the parse).
		studio_code_ai_has_access: z.boolean().optional(),
		studio_code_ai_access: z.string().optional(),
		// Remaining AI credits per pool (STU-2235). The server omits both fields
		// when the AI Credits feature is off for the account — the UI keys the
		// credit-balance design off their presence, so `undefined` (not 0) must
		// mean "feature off, keep the old design".
		//
		// `purchased_remaining` also arrives as null when billing is
		// unreachable. That is "unknown", not zero, and both read as "no
		// figure to show" — so null normalizes to undefined below rather than
		// failing the whole parse and taking the access gates down with it.
		allowance_remaining: z.number().optional(),
		purchased_remaining: z.number().nullish(),
		// Size of the purchased pool as of the last top-up: what was left then,
		// plus what was bought. The denominator for `purchased_remaining`, the
		// way `cost_cap` is for `allowance_remaining` — not a lifetime total,
		// so it can legitimately fall after a purchase. Omitted by older
		// servers; 0 means the account has never bought credits, which is "no
		// pool", not an empty one — never divide by it.
		purchased_at_top_up: z.number().nullish(),
	} )
	.transform( ( data ) => ( {
		costUsage: data.cost_usage,
		costCap: data.cost_cap,
		costResetDate: data.cost_reset_date,
		emailVerified: data.email_verified ?? true,
		hasPaymentMethod: data.has_payment_method ?? true,
		studioCodeAiHasAccess: data.studio_code_ai_has_access,
		studioCodeAiAccess: data.studio_code_ai_access,
		allowanceRemaining: data.allowance_remaining,
		purchasedRemaining: data.purchased_remaining ?? undefined,
		purchasedAtTopUp: data.purchased_at_top_up ?? undefined,
	} ) );

export type StudioAssistantQuota = z.infer< typeof studioAssistantQuotaSchema >;

/**
 * Total AI credits remaining across the allowance and purchased pools, or
 * `undefined` when the server omits both fields (AI credits off for the
 * account) — callers must hide the balance then, not show 0.
 */
export function getTotalRemainingAiCredits(
	quota: Pick< StudioAssistantQuota, 'allowanceRemaining' | 'purchasedRemaining' >
): number | undefined {
	if ( quota.allowanceRemaining === undefined && quota.purchasedRemaining === undefined ) {
		return undefined;
	}
	return ( quota.allowanceRemaining ?? 0 ) + ( quota.purchasedRemaining ?? 0 );
}

/**
 * Whether the account has ever bought AI credits. A purchased pool
 * (`purchasedAtTopUp` > 0) counts even once it is spent, and so does a
 * positive balance when the pool size is missing (older servers). Unknown
 * quota (unreachable, feature off) reads as false — the free tier is the
 * safe floor.
 */
export function hasPurchasedAiCredits(
	quota: Pick< StudioAssistantQuota, 'purchasedRemaining' | 'purchasedAtTopUp' > | null | undefined
): boolean {
	return ( quota?.purchasedAtTopUp ?? 0 ) > 0 || ( quota?.purchasedRemaining ?? 0 ) > 0;
}

/**
 * Whether the paid model tiers are unlocked: the account has bought credits
 * at some point, or it is an Automattician's, which the credit gate exempts.
 */
export function canUsePaidAiModels(
	quota: Pick< StudioAssistantQuota, 'purchasedRemaining' | 'purchasedAtTopUp' > | null | undefined,
	email: string | undefined | null
): boolean {
	return hasPurchasedAiCredits( quota ) || isAutomatticianEmail( email );
}

export type StudioCodeAiAccessState = 'available' | 'blocked' | 'not-enabled';

/**
 * Collapse the quota's access fields into the three UI states of the
 * semi-open beta (STU-2146). Gates on `studioCodeAiHasAccess` first — the
 * policy outcome the AI proxy enforces — and only consults the raw per-user
 * decision to tell an explicit block apart from a not-yet-enabled default.
 * Anything but an explicit `false` counts as available (older servers omit
 * the field, and enforcement lives in the proxy), so a future default-allow
 * flip needs no client change.
 */
export function getStudioCodeAiAccessState(
	quota: Pick< StudioAssistantQuota, 'studioCodeAiHasAccess' | 'studioCodeAiAccess' >
): StudioCodeAiAccessState {
	if ( quota.studioCodeAiHasAccess !== false ) {
		return 'available';
	}
	return quota.studioCodeAiAccess === 'blocked' ? 'blocked' : 'not-enabled';
}

// The message of the error `requestStudioAssistantQuota` rejects with when
// WordPress.com can't be reached, which browsers may not report as offline.
export const STUDIO_ASSISTANT_QUOTA_OFFLINE = 'offline';

/**
 * Fetch the account's Studio AI quota from WordPress.com. Rejects with
 * `STUDIO_ASSISTANT_QUOTA_OFFLINE` when the request can't be sent at all.
 */
export async function requestStudioAssistantQuota(
	accessToken: string
): Promise< StudioAssistantQuota > {
	const response = await fetch( STUDIO_ASSISTANT_QUOTA_URL, {
		headers: { Authorization: `Bearer ${ accessToken }` },
	} ).catch( () => {
		throw new Error( STUDIO_ASSISTANT_QUOTA_OFFLINE );
	} );
	if ( ! response.ok ) {
		throw new Error( `Failed to fetch Studio assistant quota: ${ response.status }` );
	}
	return studioAssistantQuotaSchema.parse( await response.json() );
}

/**
 * Like `requestStudioAssistantQuota`, but resolves `null` on any failure so
 * callers can fall back to static copy.
 */
export async function fetchStudioAssistantQuota(
	accessToken: string
): Promise< StudioAssistantQuota | null > {
	return requestStudioAssistantQuota( accessToken ).catch( () => null );
}

export function clampQuotaFraction( value: number, maxValue: number ): number {
	return maxValue > 0 ? Math.max( 0, Math.min( 1, value / maxValue ) ) : 0;
}

export function formatQuotaPercentage( fraction: number, locale?: string ): string {
	return new Intl.NumberFormat( locale, {
		style: 'percent',
		maximumFractionDigits: 2,
	} ).format( fraction );
}

export function formatQuotaResetDate( date: string, locale?: string ): string {
	return new Intl.DateTimeFormat( locale, {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
	} ).format( new Date( date ) );
}

type CreditQuota = Pick<
	StudioAssistantQuota,
	'costCap' | 'allowanceRemaining' | 'purchasedRemaining' | 'purchasedAtTopUp'
>;

export interface AiCreditPool {
	kind: 'free' | 'purchased';
	remaining: number;
	fraction: number | null;
}

export function getAiCreditPools( quota: CreditQuota ): AiCreditPool[] {
	const pools: AiCreditPool[] = [];
	const add = ( kind: AiCreditPool[ 'kind' ], remaining: number, total?: number ) => {
		pools.push( {
			kind,
			remaining,
			fraction: total && total > 0 ? clampQuotaFraction( remaining, total ) : null,
		} );
	};
	if ( quota.allowanceRemaining !== undefined ) {
		add( 'free', quota.allowanceRemaining, quota.costCap );
	}
	if (
		quota.purchasedRemaining !== undefined &&
		( quota.purchasedRemaining > 0 || ( quota.purchasedAtTopUp ?? 0 ) > 0 )
	) {
		add( 'purchased', quota.purchasedRemaining, quota.purchasedAtTopUp );
	}
	return pools;
}

export const LOW_CREDIT_FRACTION = 0.1;

export function getAiCreditStatus( quota: CreditQuota ) {
	if ( quota.allowanceRemaining === undefined || quota.purchasedRemaining === undefined ) {
		return { state: 'unknown' } as const;
	}
	const available = getAiCreditPools( quota ).filter( ( pool ) => pool.remaining > 0 );
	if ( ! available.length ) {
		return { state: 'empty' } as const;
	}
	if ( available.length > 1 ) {
		return { state: 'available' } as const;
	}
	const [ pool ] = available;
	if ( pool.fraction === null ) {
		return { state: 'unknown' } as const;
	}
	return pool.fraction <= LOW_CREDIT_FRACTION
		? ( { state: 'low', pool, fraction: pool.fraction } as const )
		: ( { state: 'available' } as const );
}

export function formatCreditPercentage( fraction: number, locale?: string ): string {
	const format = new Intl.NumberFormat( locale, { style: 'percent', maximumFractionDigits: 0 } );
	if ( fraction > 0 && fraction < 0.01 ) {
		/* translators: %s: one percent in the user's locale. */
		return sprintf( __( 'Less than %s' ), format.format( 0.01 ) );
	}
	return format.format( fraction );
}

export function formatFreeAllowanceLeft( fraction: number, locale?: string ): string {
	return sprintf(
		/* translators: %s: percentage of the one-time free allowance remaining. */
		__( '%s free left' ),
		formatCreditPercentage( fraction, locale )
	);
}

/**
 * User-facing copy for an account whose Studio Code AI access was explicitly
 * blocked (access === "blocked", STU-2143/STU-2146). Shared by every surface
 * so the wording stays consistent. The string wraps the support
 * call-to-action in a `<supportLink>` token: render it with
 * `createInterpolateElement`, pointing the token at
 * `WPCOM_SUPPORT_CONTACT_URL` — or at a plain `<span />` on surfaces that
 * show their own support button.
 */
export function formatAiBlockedNotice(): string {
	return __(
		/* translators: <supportLink> and </supportLink> wrap the link to WordPress.com support and must be kept as-is. */
		'Studio Code AI is blocked for this WordPress.com account. If you believe this is a mistake, <supportLink>contact WordPress.com support</supportLink>.'
	);
}

export const STUDIO_CODE_DOCS_URL = 'https://wordpress.studio/docs/studio-code/';

/**
 * Headline sentence for an account that hasn't been granted Studio Code AI
 * beta access yet (STU-2146), without a learn-more link — for surfaces that render
 * their own action button (e.g. the AccessRequirements gate). Spend on the
 * quota means the account has demonstrably used Studio Code AI this billing
 * cycle (the backend keeps reporting the real month total after access flips
 * off), so those users read that the requirement is new rather than that the
 * feature never existed for them.
 */
export function formatAiAccessRequiredHeadline(
	quota?: Pick< StudioAssistantQuota, 'costUsage' > | null
): string {
	if ( quota && quota.costUsage > 0 ) {
		return __( 'Thanks for participating in the Studio Code AI beta. Access is now limited.' );
	}
	return __( 'Studio Code AI is currently available through limited beta access.' );
}

/**
 * Full inline notice for an account without Studio Code AI beta access:
 * the headline above followed by a learn-more sentence. Deliberately distinct
 * from the blocked notice — nothing is wrong with the account; access just
 * hasn't been enabled. The sentence wraps the docs URL in a
 * `<learnMoreLink>` token: render it with `createInterpolateElement`, pointing
 * the token at `STUDIO_CODE_DOCS_URL`.
 */
export function formatAiAccessRequiredNotice(
	quota?: Pick< StudioAssistantQuota, 'costUsage' > | null
): string {
	const learnMoreSentence = __(
		/* translators: <learnMoreLink> and </learnMoreLink> wrap the documentation URL and must be kept as-is. */
		'Learn more at <learnMoreLink>wordpress.studio/docs/studio-code</learnMoreLink>.'
	);
	return `${ formatAiAccessRequiredHeadline( quota ) } ${ learnMoreSentence }`;
}

/**
 * User-facing copy for hitting the monthly AI usage cap. Shared by every
 * surface (CLI, desktop, browser UI) so the wording stays consistent. Pass
 * the quota's reset date when known to make the copy actionable.
 */
export function formatUsageCapNotice( resetDate?: string | null, locale?: string ): string {
	if ( resetDate ) {
		return sprintf(
			/* translators: %s: date the monthly AI usage limit resets (e.g. August 1, 2026). */
			__( 'You’ve reached your monthly AI usage limit. It resets on %s.' ),
			formatQuotaResetDate( resetDate, locale )
		);
	}
	return __( 'You’ve reached your monthly AI usage limit. Try again later.' );
}

/**
 * User-facing copy for having exhausted both AI credit pools — the free
 * monthly allowance and purchased credits (STU-2236). Shared by every surface
 * so the wording stays consistent. Deliberately never mentions the monthly
 * reset: unlike the usage cap, waiting doesn't fix this state — buying
 * credits does.
 */
export function formatOutOfCreditsNotice(): string {
	return __( 'You’re out of AI credits. Add more credits to continue using Studio Code.' );
}

// Crediting can trail the checkout redirect by a second or two, so a single
// refetch would report "nothing bought" for a purchase about to land.
export const AI_CREDITS_CONFIRM_ATTEMPTS = 5;
export const AI_CREDITS_CONFIRM_INTERVAL_MS = 2000;

/** Confirmation shown once a top-up is proven to have reached the balance. */
export function formatAiCreditsAddedTitle( credits: number, locale?: string ): string {
	return sprintf(
		/* translators: %s: number of AI credits the purchase added (e.g. 500,000). */
		__( '%s AI credits added' ),
		new Intl.NumberFormat( locale ).format( credits )
	);
}
