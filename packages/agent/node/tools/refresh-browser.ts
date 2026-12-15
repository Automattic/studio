import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

export const refreshBrowserTool = defineTool(
	'refresh_browser',
	'Reloads the site preview in the Studio app. It reloads in place: never stop and start the site to refresh the preview.',
	{},
	async ( _args, { host } ) => {
		host.ui?.reloadPreview();
		return textResult( 'Reloaded the site preview.' );
	},
	{
		promptSnippet: 'Reload the in-app site preview',
		annotations: READ_ONLY,
	}
);
