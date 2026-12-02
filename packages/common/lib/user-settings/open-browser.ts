import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __, sprintf } from '@wordpress/i18n';
import { readConfig } from '@studio/common/lib/config/store';
import {
	browserConfig,
	isAppBrowserId,
	isBrowserPreference,
	SUPPORTED_BROWSERS,
	type BrowserPreference,
	type SupportedBrowser,
} from './browser';
import { discoverBrowsers } from './discover-browsers';

export async function readPreferredBrowser(): Promise< BrowserPreference | null > {
	const { preferredBrowser } = ( await readConfig() ).preferences;
	return isBrowserPreference( preferredBrowser ) ? preferredBrowser : null;
}

export function getBrowserPath( browser: SupportedBrowser ): string | null {
	const config = browserConfig[ browser ];
	if ( process.platform === 'darwin' ) {
		return (
			[ '/Applications', path.join( os.homedir(), 'Applications' ), '/System/Applications' ]
				.map( ( dir ) => path.join( dir, config.macOSApp ) )
				.find( ( file ) => fs.existsSync( file ) ) ?? null
		);
	}
	if ( process.platform === 'win32' ) {
		if ( ! config.winPath ) {
			return null;
		}
		return (
			[
				process.env.ProgramFiles,
				process.env[ 'ProgramFiles(x86)' ],
				process.env.LOCALAPPDATA,
				process.env.LOCALAPPDATA && path.win32.join( process.env.LOCALAPPDATA, 'Programs' ),
			]
				.filter( ( dir ): dir is string => !! dir )
				.map( ( dir ) => path.win32.join( dir, config.winPath ) )
				.find( ( file ) => fs.existsSync( file ) ) ?? null
		);
	}
	return (
		config.linuxCommands
			.map( ( command ) => {
				for ( const dir of ( process.env.PATH ?? '' ).split( path.delimiter ).filter( Boolean ) ) {
					const candidate = path.join( dir, command );
					try {
						if ( fs.statSync( candidate ).isFile() ) {
							fs.accessSync( candidate, fs.constants.X_OK );
							return candidate;
						}
					} catch {
						continue;
					}
				}
				return null;
			} )
			.find( ( file ) => file !== null ) ?? null
	);
}

export function detectInstalledBrowsers(): Record< SupportedBrowser, boolean > {
	return Object.fromEntries(
		SUPPORTED_BROWSERS.map( ( browser ) => [ browser, !! getBrowserPath( browser ) ] )
	) as Record< SupportedBrowser, boolean >;
}

export async function openSiteInBrowser(
	url: string,
	openDefault: ( url: string ) => Promise< unknown >
): Promise< void > {
	const parsed = new URL( url );
	if ( ! [ 'http:', 'https:' ].includes( parsed.protocol ) ) {
		throw new Error( 'Unsupported browser URL' );
	}
	const browser = await readPreferredBrowser();
	if ( ! browser ) {
		await openDefault( parsed.toString() );
		return;
	}
	const { file, args } = await getBrowserLaunch( browser );
	await launch( file, [ ...args, parsed.toString() ] );
}

// A known browser is looked for where it usually lives, then like any other
// through the OS, which also finds it elsewhere.
async function getBrowserLaunch( browser: BrowserPreference ) {
	const executable = isAppBrowserId( browser ) ? null : getBrowserPath( browser );
	if ( executable ) {
		return process.platform === 'darwin'
			? { file: 'open', args: [ '-a', executable ] }
			: { file: executable, args: [] };
	}
	const found = ( await discoverBrowsers() ).find( ( { id } ) => id === browser );
	if ( found ) {
		return found.launch;
	}
	throw new Error(
		isAppBrowserId( browser )
			? __( 'The browser chosen in Settings is no longer installed. Choose another browser there.' )
			: sprintf(
					__( '%s is no longer installed. Choose another browser in Settings.' ),
					browserConfig[ browser ].name
			  )
	);
}

function launch( command: string, args: string[] ): Promise< void > {
	return new Promise< void >( ( resolve, reject ) => {
		const child = spawn( command, args, { detached: true, stdio: 'ignore' } );
		child.once( 'error', reject );
		if ( process.platform === 'darwin' ) {
			child.once( 'exit', ( code ) =>
				code === 0 ? resolve() : reject( new Error( __( 'Failed to open browser' ) ) )
			);
		} else {
			child.once( 'spawn', () => {
				child.unref();
				resolve();
			} );
		}
	} );
}
