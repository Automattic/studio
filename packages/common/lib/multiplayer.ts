/**
 * Whether a chat can have several bots, each message going to those it mentions. Off unless
 * `STUDIO_MULTIPLAYER=1` is set in the environment of the CLI or of the Studio app, whose CLI
 * processes inherit it.
 */
export function isMultiplayerEnabled(): boolean {
	return process.env.STUDIO_MULTIPLAYER === '1';
}
