import { __ } from '@wordpress/i18n';
import { StudioArgv } from 'cli/types';

export const builder = async ( yargs: StudioArgv ) => {
	const { parseSyncOptions } = await import( 'cli/lib/sync-api' );
	return yargs
		.option( 'options', {
			type: 'string',
			description: __(
				'Comma-separated sync options: all, sqls, uploads, plugins, themes, contents'
			),
			coerce: ( val: string | undefined ) =>
				val !== undefined ? parseSyncOptions( val ) : undefined,
		} )
		.option( 'remote-site', {
			type: 'string',
			description: __(
				'Remote site URL or ID, or `<provider>[:<site>]` for a site on another provider, such as `spacefast` to publish a static copy to Spacefast, or `ssh:<user@host:/path>` for a WordPress site on a server you reach over SSH'
			),
		} )
		.option( 'include-only', {
			type: 'string',
			array: true,
			description: __(
				'Only push these paths from the selection made with --options, relative to wp-content, such as themes/my-theme'
			),
		} )
		.option( 'overwrite-live-changes', {
			type: 'boolean',
			description: __(
				'Push the database even if the live site changed since your last pull or push, replacing those changes'
			),
		} )
		.option( 'dry-run', {
			alias: 'preview',
			type: 'boolean',
			description: __( 'Show which site would be overwritten and with what, without pushing' ),
			default: false,
		} );
};

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'push',
		describe: __( 'Push your local site to a WordPress.com site, or publish it to Spacefast' ),
		builder,
		handler: async ( argv ) => {
			const { commandHandler } = await import( 'cli/commands/push' );
			return commandHandler( argv );
		},
	} );
};
