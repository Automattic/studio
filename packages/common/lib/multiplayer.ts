/**
 * Whether multiplayer mode is on: chats that can have several bots, which live in a WordPress that
 * Studio runs for the user. In development: off unless `STUDIO_MULTIPLAYER=1` is set in the
 * environment of the CLI, of the Studio app, whose CLI processes inherit it, or of the build of
 * Studio Cloud. While it's off, Studio works as if none of it existed.
 */
export function isMultiplayerEnabled(): boolean {
	return process.env.STUDIO_MULTIPLAYER === '1';
}
