/**
 * Whether Studio lists the conversations a remote site's agent recorded on the site, such as
 * Discord threads, read-only beside the site's chats. A proof of concept: set
 * `STUDIO_ENABLE_SITE_CONVERSATIONS` in the environment of the Studio app to try it.
 */
export function isSiteConversationsEnabled(): boolean {
	return Boolean( process.env.STUDIO_ENABLE_SITE_CONVERSATIONS );
}
