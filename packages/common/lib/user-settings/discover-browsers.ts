import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findOnPath } from './app-paths';
import {
	browserConfig,
	SUPPORTED_BROWSERS,
	type BrowserPreference,
	type InstalledBrowser,
	type SupportedBrowser,
} from './browser';
import { readCommand } from './default-browser';
import { readMacApps, type MacApp } from './mac-apps';

/**
 * Every browser the OS knows about, not only those Studio has an entry for: on
 * macOS the apps Launch Services lists for web links, on Windows the registered
 * browsers (`StartMenuInternet`), on Linux the desktop entries that handle
 * `https` links. One Studio knows comes back under its own key, so a saved
 * preference keeps working; any other gets an `app:` ID.
 */

export interface DiscoveredBrowser extends InstalledBrowser {
	// Run with the URL appended.
	launch: { file: string; args: string[] };
}

function knownBrowser( match: ( browser: SupportedBrowser ) => boolean ) {
	return SUPPORTED_BROWSERS.find( match );
}

export function fromMacApps( apps: MacApp[] ): DiscoveredBrowser[] {
	return apps.map( ( app ) => {
		const appName = path.posix.basename( app.path );
		const known = knownBrowser( ( browser ) => browserConfig[ browser ].macOSApp === appName );
		return {
			id: known ?? `app:${ app.bundleId }`,
			name: known ? browserConfig[ known ].name : app.name || app.bundleId,
			launch: { file: 'open', args: [ '-b', app.bundleId ] },
		};
	} );
}

function registryValues( output: string ) {
	const keys = new Map< string, Map< string, string > >();
	let current: Map< string, string > | undefined;
	for ( const line of output.split( /\r?\n/ ) ) {
		if ( /^HKEY_/i.test( line ) ) {
			current = new Map();
			keys.set( line.trim(), current );
			continue;
		}
		// The default value's name is localized ("(Default)", "(Standard)"…), but always in parentheses.
		const value = line.match( /^\s+(\(.*?\)|\S+)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/ );
		if ( current && value ) {
			current.set( value[ 1 ].startsWith( '(' ) ? '' : value[ 1 ], value[ 2 ].trim() );
		}
	}
	return keys;
}

function executableFromCommand( command: string ): string | null {
	const quoted = command.match( /^"([^"]+)"/ );
	if ( quoted ) {
		return quoted[ 1 ];
	}
	return command.match( /^(.+?\.exe)\b/i )?.[ 1 ] ?? null;
}

// Parses `reg query <root>\SOFTWARE\Clients\StartMenuInternet /s`.
export function parseWindowsBrowsers( output: string ): DiscoveredBrowser[] {
	const keys = registryValues( output );
	const browsers: DiscoveredBrowser[] = [];
	for ( const [ keyPath, values ] of keys ) {
		const key = keyPath.match( /\\StartMenuInternet\\([^\\]+)$/i )?.[ 1 ];
		if ( ! key ) {
			continue;
		}
		const command = keys.get( `${ keyPath }\\shell\\open\\command` )?.get( '' );
		const file = command ? executableFromCommand( command ) : null;
		if ( ! file ) {
			continue;
		}
		const normalized = file.replace( /\\/g, '/' ).toLowerCase();
		const known = knownBrowser(
			( browser ) =>
				!! browserConfig[ browser ].winPath &&
				normalized.endsWith( `/${ browserConfig[ browser ].winPath.toLowerCase() }` )
		);
		const name = values.get( '' );
		browsers.push( {
			id: known ?? `app:${ key }`,
			name: known ? browserConfig[ known ].name : name && ! name.startsWith( '@' ) ? name : key,
			launch: { file, args: [] },
		} );
	}
	return browsers;
}

// Splits a desktop entry's `Exec` line and drops its field codes (`%u`, `%F`…).
export function splitExec( exec: string ): string[] {
	const args: string[] = [];
	for ( const match of exec.matchAll( /"((?:\\.|[^"\\])*)"|(\S+)/g ) ) {
		const arg = match[ 1 ] !== undefined ? match[ 1 ].replace( /\\(.)/g, '$1' ) : match[ 2 ];
		if ( ! /^%[a-zA-Z]$/.test( arg ) ) {
			args.push( arg.replace( /%%/g, '%' ) );
		}
	}
	return args;
}

// Reads a desktop entry that opens `https` links, or `null` for any other.
export function parseDesktopEntry(
	id: string,
	content: string,
	resolveCommand: ( command: string ) => string | null = findOnPath
): DiscoveredBrowser | null {
	const section = content.split( /^\[Desktop Entry\]\s*$/m )[ 1 ]?.split( /^\[/m )[ 0 ];
	if ( ! section ) {
		return null;
	}
	const field = ( name: string ) =>
		section.match( new RegExp( `^${ name }\\s*=\\s*(.*)$`, 'm' ) )?.[ 1 ].trim();
	const mimeTypes = ( field( 'MimeType' ) ?? '' ).split( ';' );
	if (
		field( 'Type' ) !== 'Application' ||
		field( 'NoDisplay' ) === 'true' ||
		field( 'Hidden' ) === 'true' ||
		! mimeTypes.includes( 'x-scheme-handler/https' )
	) {
		return null;
	}
	const [ command, ...args ] = splitExec( field( 'Exec' ) ?? '' );
	const file =
		command && ( path.posix.isAbsolute( command ) ? command : resolveCommand( command ) );
	const name = field( 'Name' );
	if ( ! file || ! name ) {
		return null;
	}
	const known = knownBrowser( ( browser ) =>
		browserConfig[ browser ].linuxCommands.includes( path.posix.basename( file ) )
	);
	return {
		id: known ?? `app:${ id }`,
		name: known ? browserConfig[ known ].name : name,
		launch: { file, args },
	};
}

async function discoverLinuxBrowsers(): Promise< DiscoveredBrowser[] > {
	const directories = [
		process.env.XDG_DATA_HOME || path.join( os.homedir(), '.local/share' ),
		...( process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share' ).split( ':' ),
	].map( ( directory ) => path.join( directory, 'applications' ) );
	const seen = new Set< string >();
	const browsers: DiscoveredBrowser[] = [];
	// Earlier directories override later ones, as the desktop does.
	for ( const directory of directories ) {
		const files = await fs.readdir( directory ).catch( () => [] as string[] );
		for ( const file of files ) {
			if ( ! file.endsWith( '.desktop' ) || seen.has( file ) ) {
				continue;
			}
			seen.add( file );
			const content = await fs.readFile( path.join( directory, file ), 'utf8' ).catch( () => '' );
			const browser = parseDesktopEntry( file, content );
			if ( browser ) {
				browsers.push( browser );
			}
		}
	}
	return browsers;
}

function readRegistry( key: string ): Promise< string > {
	return readCommand( 'reg.exe', [ 'query', key, '/s' ] ).catch( () => '' );
}

async function discoverWindowsBrowsers(): Promise< DiscoveredBrowser[] > {
	const outputs = await Promise.all(
		[ 'HKCU', 'HKLM' ].map( ( root ) =>
			readRegistry( `${ root }\\SOFTWARE\\Clients\\StartMenuInternet` )
		)
	);
	return outputs.flatMap( parseWindowsBrowsers );
}

// One entry per browser ID, sorted by name.
export function uniqueBrowsers< T extends InstalledBrowser >( browsers: T[] ): T[] {
	const byId = new Map< BrowserPreference, T >();
	for ( const browser of browsers ) {
		if ( ! byId.has( browser.id ) ) {
			byId.set( browser.id, browser );
		}
	}
	return [ ...byId.values() ].sort( ( a, b ) => a.name.localeCompare( b.name ) );
}

/** `macApps` saves a second Launch Services lookup when the caller already made one. */
export async function discoverBrowsers( macApps?: MacApp[] ): Promise< DiscoveredBrowser[] > {
	try {
		if ( process.platform === 'darwin' ) {
			return uniqueBrowsers( fromMacApps( macApps ?? ( await readMacApps( [] ) ).browsers ) );
		}
		if ( process.platform === 'win32' ) {
			return uniqueBrowsers( await discoverWindowsBrowsers() );
		}
		if ( process.platform === 'linux' ) {
			return uniqueBrowsers( await discoverLinuxBrowsers() );
		}
	} catch {
		// Finding browsers is best effort; the known ones are still checked on disk.
	}
	return [];
}
