/**
 * Whether Studio lists the conversations a remote site's agent recorded on the site, such as
 * Discord threads, read-only beside the site's chats. A proof of concept: set
 * `STUDIO_ENABLE_SITE_CONVERSATIONS` in the Desktop app’s environment to try it.
 * At app.wordpress.studio, set `localStorage.setItem( 'studio:site-conversations', '1' )`
 * and reload instead. The browser has no environment variables.
 */
export function isSiteConversationsEnabled(): boolean {
	return Boolean( process.env.STUDIO_ENABLE_SITE_CONVERSATIONS );
}
