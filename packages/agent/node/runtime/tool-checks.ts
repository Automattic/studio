import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SiteChanges, type SiteSnapshot } from '../site-changes';
import type { HostSite, StudioAgentHost } from '@studio/agent/core/host';

// Where pi's file tools put a path: with `~` expanded, where a `file://` URL points, or, on Windows,
// on the drive a shell path such as `/c/Users` names.
export function resolveToolPath( root: string, file: string ): string {
	if ( file.startsWith( 'file://' ) ) {
		return fileURLToPath( file );
	}
	if ( process.platform === 'win32' ) {
		file = file.replace(
			/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/([^\\]*))?$/i,
			( _, drive: string, name = '' ) => `${ drive }:/${ name }`
		);
	}
	const inHome = file === '~' || /^~[/\\]/.test( file );
	return path.resolve( root, inHome ? path.join( os.homedir(), file.slice( 1 ) ) : file );
}

type CheckedTool = {
	name: string;
	annotations?: { readOnlyHint?: boolean };
	readsOnly?: ( args: never ) => boolean;
};

export function onlyReads( { annotations, readsOnly }: CheckedTool, params: unknown ): boolean {
	return !! annotations?.readOnlyHint || !! readsOnly?.( params as never );
}

export function checksSiteChanges( tool: CheckedTool, params: unknown ): boolean {
	// Bash counts as only reading for the site preview, but a command can change any site.
	return tool.name === 'Bash' || ! onlyReads( tool, params );
}

async function sitesOfCall(
	host: StudioAgentHost,
	toolName: string,
	params: unknown,
	activeSitePath?: string
): Promise< HostSite[] > {
	// A shell command can change any local site, no matter where it starts.
	if ( toolName === 'Bash' ) {
		return host.sites.all();
	}
	const { nameOrPath, path: file, images } = ( params ?? {} ) as Record< string, unknown >;
	if ( typeof nameOrPath === 'string' ) {
		return [ await host.sites.resolve( nameOrPath ) ];
	}
	const files = typeof file === 'string' ? [ file ] : [];
	if ( toolName === 'generate_images' && Array.isArray( images ) ) {
		for ( const image of images ) {
			if ( typeof image?.path === 'string' ) {
				files.push( image.path );
			}
		}
	}
	if ( files.length ) {
		const absolute = files.map( ( file ) =>
			resolveToolPath( activeSitePath ?? host.sitesRoot, file )
		);
		return ( await host.sites.all() ).filter( ( site ) =>
			absolute.some( ( file ) => {
				const relative = path.relative( site.path, file );
				return (
					relative !== '..' &&
					! relative.startsWith( '..' + path.sep ) &&
					! path.isAbsolute( relative )
				);
			} )
		);
	}
	const active = activeSitePath && ( await host.sites.findByFolder( activeSitePath ) );
	return active ? [ active ] : [];
}

/** Serialize write calls through their checks, even when the client issues them together. */
export class AfterChecks {
	private running: Promise< void > = Promise.resolve();
	private readonly changes: SiteChanges;

	constructor( private readonly host: StudioAgentHost ) {
		this.changes = new SiteChanges( host );
	}

	settle(): Promise< void > {
		return this.running;
	}

	async raise( signal: AbortSignal ): Promise< string[] > {
		await this.settle();
		return signal.aborted ? [] : this.changes.raise( signal );
	}

	run< T >(
		toolName: string,
		params: unknown,
		options: {
			surface: 'chat' | 'mcp';
			activeSitePath?: string;
			onNotes: ( notes: string[] ) => void;
			signal?: AbortSignal;
		},
		execute: () => Promise< T >
	): Promise< T > {
		const scope = this.running.then( async (): Promise< SiteSnapshot[] > => {
			try {
				if ( options.signal?.aborted ) {
					return [];
				}
				const sites = await sitesOfCall( this.host, toolName, params, options.activeSitePath );
				return await this.changes.snapshot( sites );
			} catch {
				return [];
			}
		} );
		const result = scope.then( () => {
			options.signal?.throwIfAborted();
			return execute();
		} );
		const check = async () =>
			options.onNotes( await this.changes.settle( await scope, options.surface ) );
		this.running = result.then( check, check ).catch( () => undefined );
		// Only chat can place a note after the result has been returned.
		const checked = this.running;
		return options.surface === 'chat' ? result : result.finally( () => checked );
	}
}
