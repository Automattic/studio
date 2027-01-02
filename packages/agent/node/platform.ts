import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { BlockList, isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readUserSkillInstructions } from '@studio/common/lib/user-skills';
import { setPlatform } from '@studio/agent/core/platform';
import { localSite } from '@studio/agent/node/local-site';
import type { StudioAgentHost } from '@studio/agent/core/host';

// Loopback, private, link-local and shared address ranges: other software on
// this machine or its network, which the browser tools only reach for a Studio site.
const LOCAL_NETWORK = new BlockList();
for ( const [ address, prefix ] of [
	[ '0.0.0.0', 8 ],
	[ '10.0.0.0', 8 ],
	[ '100.64.0.0', 10 ],
	[ '127.0.0.0', 8 ],
	[ '169.254.0.0', 16 ],
	[ '172.16.0.0', 12 ],
	[ '192.168.0.0', 16 ],
] as const ) {
	LOCAL_NETWORK.addSubnet( address, prefix, 'ipv4' );
}
for ( const [ address, prefix ] of [
	[ '::', 128 ],
	[ '::1', 128 ],
	[ 'fc00::', 7 ],
	[ 'fe80::', 10 ],
] as const ) {
	LOCAL_NETWORK.addSubnet( address, prefix, 'ipv6' );
}
const LOOPBACK = new BlockList();
LOOPBACK.addSubnet( '127.0.0.0', 8, 'ipv4' );
LOOPBACK.addAddress( '::1', 'ipv6' );

function inRange( range: BlockList, host: string ): boolean {
	const version = isIP( host );
	return version !== 0 && range.check( host, version === 4 ? 'ipv4' : 'ipv6' );
}

// The host's folder for images, or a temporary one when it has none or it fails.
async function imagesDirectory( host: StudioAgentHost ): Promise< string > {
	try {
		const directory = await host.imagesDirectory?.();
		if ( directory ) {
			await mkdir( directory, { recursive: true } );
			return directory;
		}
	} catch ( error ) {
		// Files in the temporary folder are purged by the OS, so persisted artifacts
		// eventually show as unavailable and this line is the only clue why.
		console.warn( '[screenshots] falling back to a temporary directory:', error );
	}
	return mkdtemp( path.join( os.tmpdir(), 'studio-screenshot-' ) );
}

// The agent on a computer: its files, its sites and the browser Studio launches.
setPlatform( {
	path,
	network: {
		isLocal: ( address ) => inRange( LOCAL_NETWORK, address ),
		isLoopback: ( address ) => inRange( LOOPBACK, address ),
	},
	// Loaded on first use: it brings Playwright.
	browser: {
		open: async ( target, options ) =>
			( await import( '@studio/agent/node/pages' ) ).openPage( target, options ),
		fetchText: async ( url, options ) =>
			( await import( '@studio/agent/node/pages' ) ).fetchText( url, options ),
	},
	localSite,
	readFile: ( file ) =>
		readFile( path.resolve( file.startsWith( 'file://' ) ? fileURLToPath( file ) : file ) ),
	async saveImage( host, name, bytes ) {
		const file = path.join( await imagesDirectory( host ), name );
		await writeFile( file, bytes, { mode: 0o600 } );
		return { path: file, fileUrl: pathToFileURL( file ).href };
	},
	readUserSkill: readUserSkillInstructions,
} );
