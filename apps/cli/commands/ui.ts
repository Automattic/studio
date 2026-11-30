import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getStudioUserAgent } from '@studio/common/lib/user-agent';
import { __ } from '@wordpress/i18n';
import { openBrowser } from 'cli/lib/browser';
import { capturePreview } from 'cli/lib/capture-preview';
import { getTracksOrigin, recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import type { builder } from 'cli/commands/ui.command';
import type { CommandArgs } from 'cli/types';
export async function commandHandler( argv: CommandArgs< typeof builder > ) {
	// `@studio/local` is bundled into the CLI from source (see the vite
	// alias); the dynamic import keeps Express off the startup path of
	// every other command.
	const [ { startLocalServer }, { getSessionsDirectory }, { STUDIO_SITES_ROOT } ] =
		await Promise.all( [
			import( '@studio/local' ),
			import( '@studio/common/lib/well-known-paths' ),
			import( 'cli/lib/site-paths' ),
		] );

	// The server forks this same CLI for site + agent operations. When run
	// from the packaged CLI, `process.argv[1]` is that binary;
	// `STUDIO_CLI_BIN` overrides it for development.
	const cliBinary = process.env.STUDIO_CLI_BIN ?? process.argv[ 1 ];

	// Everything forked from here inherits this, so browser usage isn't counted as
	// bare CLI. `v2` because the browser serves `apps/ui`.
	process.env.STUDIO_TRACKS_ORIGIN = 'studio-browser:v2';

	// The built browser UI (apps/ui `dist-local`) is copied next to the CLI
	// bundle at build time. In dev it may be absent — the server then
	// serves the API only and the UI is run via
	// `npm run dev:local --workspace=apps/ui`.
	const uiDist =
		process.env.STUDIO_LOCAL_UI_DIST ??
		path.join( path.dirname( fileURLToPath( import.meta.url ) ), 'ui' );

	const accessToken = crypto.randomBytes( 32 ).toString( 'base64url' );
	const server = await startLocalServer( {
		cliBinary,
		sessionsRoot: getSessionsDirectory(),
		sitesRoot: STUDIO_SITES_ROOT,
		port: argv.port as number | undefined,
		uiDist,
		// The CLI wrapper owns the opt-out and the common props.
		recordTracksEvent: ( event, props ) =>
			recordTracksEvent( event, { ...getTracksOrigin(), ...props } ),
		capturePreview,
		userAgent: getStudioUserAgent( __STUDIO_CLI_VERSION__ ),
		accessToken,
	} );
	const signInUrl = `${ server.url }/?token=${ accessToken }`;

	// The browser UI's equivalent of the desktop's `appBoot` launch event. No
	// `is_first_launch`: the marker the desktop reads and the install id are
	// shared, so neither can tell a first browser launch from a first desktop one.
	void recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH, { ...getTracksOrigin() } ).catch(
		() => undefined
	);

	console.log( '' );
	console.log( __( 'WordPress Studio is running at:' ) );
	console.log( `  ${ signInUrl }` );
	console.log( '' );
	console.log( __( 'Press Ctrl+C to stop.' ) );

	// Through a file only this user can read: a URL passed to the browser shows in the process list.
	const openDirectory = argv.open ? fs.mkdtempSync( path.join( os.tmpdir(), 'studio-ui-' ) ) : null;
	if ( openDirectory ) {
		const openFile = path.join( openDirectory, 'open.html' );
		fs.writeFileSync(
			openFile,
			`<!DOCTYPE html><meta http-equiv="refresh" content="0;url=${ signInUrl }">`,
			{ mode: 0o600 }
		);
		await openBrowser( pathToFileURL( openFile ).href ).catch( () => undefined );
	}

	const shutdown = () => {
		if ( openDirectory ) {
			fs.rmSync( openDirectory, { recursive: true, force: true } );
		}
		void server.close().finally( () => process.exit( 0 ) );
	};
	process.on( 'SIGINT', shutdown );
	process.on( 'SIGTERM', shutdown );
}
