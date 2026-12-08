// Sign-in and dashboard screens say nothing about what the site looks like.
export function isSitePreviewPath( pagePath: string ): boolean {
	return ! /^\/(wp-admin|wp-login\.php|studio-auto-login)\b/.test( pagePath );
}
