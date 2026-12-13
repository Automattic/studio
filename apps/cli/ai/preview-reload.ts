import os from 'node:os';
import path from 'node:path';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { HostSite } from '@studio/agent/node';

const WP_CLI_PREVIEW_CHANGES: Readonly< Record< string, readonly string[] > > = {
	comment: [
		'approve',
		'create',
		'delete',
		'spam',
		'trash',
		'unapprove',
		'unspam',
		'untrash',
		'update',
	],
	media: [ 'import', 'regenerate' ],
	menu: [
		'create',
		'delete',
		'item add-custom',
		'item add-post',
		'item add-term',
		'item delete',
		'item update',
		'location assign',
		'location remove',
	],
	option: [ 'add', 'delete', 'patch', 'update' ],
	plugin: [ 'activate', 'deactivate', 'delete', 'install', 'toggle', 'uninstall', 'update' ],
	post: [
		'create',
		'delete',
		'generate',
		'update',
		'meta add',
		'meta delete',
		'meta patch',
		'meta update',
		'term add',
		'term remove',
		'term set',
	],
	rewrite: [ 'flush', 'structure' ],
	term: [
		'create',
		'delete',
		'generate',
		'update',
		'meta add',
		'meta delete',
		'meta patch',
		'meta update',
	],
	theme: [
		'activate',
		'delete',
		'disable',
		'enable',
		'install',
		'update',
		'mod remove',
		'mod set',
	],
	widget: [ 'add', 'deactivate', 'delete', 'move', 'reset', 'update' ],
};

function changesPreviewThroughWpCli( args: string[] ): boolean {
	const [ command, action, subcommand ] = args;
	if ( command === 'import' ) return true;
	if ( ! Object.prototype.hasOwnProperty.call( WP_CLI_PREVIEW_CHANGES, command ) ) return false;
	const actions = WP_CLI_PREVIEW_CHANGES[ command ];
	return actions.includes( action ) || actions.includes( `${ action } ${ subcommand }` );
}

const PREVIEW_CONTENT_DIRECTORIES = new Set( [ 'themes', 'plugins', 'mu-plugins', 'uploads' ] );

function changesPreviewFile( sitesRoot: string, sitePath: string, file: string ): boolean {
	const withoutAt = file.replace( /^@/, '' );
	const expanded = withoutAt.startsWith( '~/' )
		? path.join( os.homedir(), withoutAt.slice( 1 ) )
		: withoutAt;
	const relative = path.relative( sitePath, path.resolve( sitesRoot, expanded ) );
	const [ directory, section ] = relative.split( path.sep );
	return directory === 'wp-content' && PREVIEW_CONTENT_DIRECTORIES.has( section );
}

export function createPreviewReloadTracker(
	sitesRoot: string,
	site: Pick< HostSite, 'id' | 'path' >,
	reloadPreview: () => void
) {
	let needsReload = false;
	const fileWrites = new Set< string >();

	function reload() {
		needsReload = false;
		reloadPreview();
	}

	return {
		onEvent( event: AgentSessionEvent ) {
			if (
				event.type === 'tool_execution_start' &&
				( event.toolName === 'Write' || event.toolName === 'Edit' )
			) {
				const file = ( event.args as { path?: unknown } | undefined )?.path;
				if ( typeof file === 'string' && changesPreviewFile( sitesRoot, site.path, file ) ) {
					fileWrites.add( event.toolCallId );
				}
			}
			if (
				event.type === 'tool_execution_end' &&
				fileWrites.delete( event.toolCallId ) &&
				! event.isError
			) {
				needsReload = true;
			}
		},
		afterWpCli( siteId: string, args: string[], exitCode: number ) {
			if ( exitCode === 0 && siteId === site.id && changesPreviewThroughWpCli( args ) ) {
				needsReload = true;
			}
		},
		reload,
		flush() {
			if ( needsReload ) reload();
		},
	};
}
