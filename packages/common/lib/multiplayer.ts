import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';

/**
 * Whether multiplayer mode is on: chats that can have several bots, which live in a WordPress that
 * Studio runs for the user. An experimental feature (`experimental-features-list.ts`); while it's
 * off, Studio works as if none of it existed.
 */
export function isMultiplayerEnabled(): boolean {
	return isExperimentalFeatureEnabled( 'multiplayer' );
}
