import { isAutomatticianEmail } from '@studio/common/lib/automattician';
import { getBrowserTracksProps } from '@studio/common/lib/browser-tracks';
import {
	__buildTracksPixelUrl,
	TRACKS_EVENTS,
	type TracksEventName,
	type TracksProps,
} from '@studio/common/lib/record-tracks-event';
import { readAnalyticsOptOut } from './user-settings';
import type { LiveSignIn } from './auth';

// WordPress Studio's version, set by the build (`apps/ui/vite.config.ts`).
declare const __STUDIO_VERSION__: string;

// Studio Cloud's Tracks sender, for the page and the agent's worker alike. Only a signed-in user's
// events are recorded, linked to their WordPress.com account, and none once they turn usage
// statistics off. See `docs/design-docs/analytics-tracks.md`.

interface TracksUser {
	id: number;
	email: string;
}

// Development builds, unit tests and browsers a test drives log instead.
function canSend(): boolean {
	return import.meta.env.PROD && ! globalThis.navigator?.webdriver;
}

function isTestEnvironment(): boolean {
	const host = globalThis.location?.hostname;
	return ! import.meta.env.PROD || host === 'localhost' || host === '127.0.0.1';
}

export async function recordLiveTracksEvent(
	user: TracksUser | undefined,
	event: TracksEventName,
	props: TracksProps = {}
): Promise< void > {
	if ( ! user || ( await readAnalyticsOptOut().catch( () => true ) ) ) {
		return;
	}
	const browser = getBrowserTracksProps( globalThis.navigator?.userAgent );
	const sent: TracksProps = {
		...props,
		platform: browser?.browser_name ?? 'other',
		...browser,
		app_version: __STUDIO_VERSION__,
		channel: 'studio-cloud',
		ui_version: 'v2',
		is_a11n: isAutomatticianEmail( user.email ),
		is_test: isTestEnvironment(),
	};
	if ( ! canSend() ) {
		console.info( `Would have recorded Tracks event: ${ event }`, sent );
		return;
	}
	const url = __buildTracksPixelUrl(
		event,
		{ type: 'wpcom:user_id', id: String( user.id ) },
		sent
	);
	await fetch( url, { mode: 'no-cors', credentials: 'omit', keepalive: true } ).catch(
		() => undefined
	);
}

export const TRACKED_SIGN_IN_KEY = 'studio-live:tracked-sign-in';

// Records each sign-in once, in whichever of the browser's tabs sees it first.
export function recordSignIn( signIn: LiveSignIn | null ): void {
	if ( ! signIn ) return;
	const marker = `${ signIn.user.id }:${ signIn.expiresAt }`;
	if ( localStorage.getItem( TRACKED_SIGN_IN_KEY ) === marker ) return;
	localStorage.setItem( TRACKED_SIGN_IN_KEY, marker );
	void recordLiveTracksEvent( signIn.user, TRACKS_EVENTS.WPCOM_AUTH, {
		success: true,
		source: 'unknown',
	} );
}
