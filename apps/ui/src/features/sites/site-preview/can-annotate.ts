import { isElectron } from './preview-surface/webview';
import type { Connector } from '@/data/core';

/**
 * Whether the preview can annotate a site's pages. A local site's pages carry
 * the bridge that runs the inspector, and the Desktop app injects it into its
 * webview. Of the live sites, only those a host signs the preview in to carry
 * it, through the preview plugin.
 */
export function canAnnotateSite( connector: Connector, live: boolean ): boolean {
	return ! live || ( ! isElectron() && !! connector.signInLivePreview );
}
