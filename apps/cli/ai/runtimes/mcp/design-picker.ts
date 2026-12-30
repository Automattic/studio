import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppPage } from 'cli/ai/runtimes/mcp/library';

export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

let page: AppPage | null | undefined;

// The MCP App that shows present_design_options' previews under the tool call; a click sends
// the pick as the user's message. The CLI build copies the page (apps/mcp-ui) next to its
// chunks once built (`npm run cli:build:mcp-ui`); without it the options go to the agent.
export function designPickerPage(): AppPage | null {
	if ( page === undefined ) {
		try {
			const text = readFileSync(
				path.resolve( import.meta.dirname, 'mcp-ui', 'design-picker.html' ),
				'utf8'
			);
			// Hosts cache a page by its URI, so a changed page needs a new one.
			const hash = createHash( 'sha256' ).update( text ).digest( 'hex' ).slice( 0, 12 );
			page = { uri: `ui://studio/design-picker-${ hash }.html`, name: 'Design options', text };
		} catch {
			page = null;
		}
	}
	return page;
}
