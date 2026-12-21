import type { Connector } from '@/data/core';

/**
 * Whether the preview can annotate a site's pages. A local site's pages carry
 * the bridge that runs the inspector, and the Desktop app injects it into its
 * webview. A live site's preview takes the inspector once it signs in, where
 * the host signs it in through the preview plugin.
 */
export function canAnnotateSite( connector: Connector, live: boolean ): boolean {
	return ! live || !! connector.signInLivePreview;
}
