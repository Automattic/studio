import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPageBrowser } from '@studio/agent/core/pages';
import { getSharedBrowser } from '@studio/agent/node/browser-utils';

export {
	pageBrowserCheck,
	pageHtml,
	pageStatus,
	type PageOptions,
	type PageSignIn,
} from '@studio/agent/core/pages';

// Pages open in the browser Studio launches on this computer.
export const { open: openPage, fetchText } = createPageBrowser( {
	browser: getSharedBrowser,
	async documentUrl( html ) {
		const directory = await mkdtemp( path.join( os.tmpdir(), 'studio-page-' ) );
		const documentFile = path.join( directory, 'index.html' );
		// The BOM makes the browser read the file as UTF-8 even when the
		// document does not declare a charset.
		await writeFile( documentFile, `\ufeff${ html }` );
		return {
			url: pathToFileURL( documentFile ).href,
			dispose: () => void rm( directory, { recursive: true, force: true } ),
		};
	},
} );
