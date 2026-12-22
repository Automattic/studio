import path from 'path';
import { type AgentTool } from '@earendil-works/pi-agent-core';
import {
	createEditTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	createReadTool,
	createWriteTool,
} from '@earendil-works/pi-coding-agent';
import type { LiveSiteAccess, LiveSiteFiles } from '@studio/providers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AgentToolAny = AgentTool< any >;

const IMAGE_TYPES: Record< string, string > = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
};

const GREP_LIMIT = 100;
const GREP_MAX_CHARACTERS = 50 * 1024;

// pi resolves a tool's path by this computer's rules, which on Windows make the server's `/var/www`
// into `C:\var\www`.
const serverPath = ( file: string ) =>
	path.sep === '/' ? file : file.replace( /^[A-Za-z]:(?=\\)/, '' ).replace( /\\/g, '/' );

// When no spelling of a folder's path exists, pi names it by the path it resolved.
function namingServerPaths( tool: AgentToolAny ): AgentToolAny {
	return {
		...tool,
		execute: async ( ...call ) => {
			try {
				return await tool.execute( ...call );
			} catch ( error ) {
				const [ , missing ] =
					/^Path not found: (.*)$/.exec( error instanceof Error ? error.message : '' ) ?? [];
				throw missing ? new Error( `Path not found: ${ serverPath( missing ) }` ) : error;
			}
		},
	};
}

function withServerPaths( files: LiveSiteFiles ): LiveSiteFiles {
	return {
		read: ( file, write ) => files.read( serverPath( file ), write ),
		write: ( file, content ) => files.write( serverPath( file ), content ),
		remove: ( file ) => files.remove( serverPath( file ) ),
		mkdir: ( folder ) => files.mkdir( serverPath( folder ) ),
		type: ( file ) => files.type( serverPath( file ) ),
		list: ( folder ) => files.list( serverPath( folder ) ),
		glob: ( pattern, folder, options ) => files.glob( pattern, serverPath( folder ), options ),
		grep: ( search ) => files.grep( search ),
	};
}

// pi checks a file, then reads it, which the server does in one command: the check reads the file,
// and the read that follows takes what it read.
function checkedRead( files: LiveSiteFiles, write: boolean ) {
	const checked = new Map< string, Buffer >();
	const read = async ( file: string ) => {
		const bytes = await files.read( file, write );
		return Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	};
	return {
		access: async ( file: string ) => void checked.set( file, await read( file ) ),
		readFile: async ( file: string ) => {
			const bytes = checked.get( file ) ?? ( await read( file ) );
			checked.delete( file );
			return bytes;
		},
	};
}

/**
 * The file tools, as pi makes them, on a live site's server: Read, Write, Edit, Ls and Glob through
 * the site's file operations, and Grep, whose search pi always runs on this computer, on the server.
 * Paths resolve from the site's folder there.
 */
export function createLiveFileTools( live: LiveSiteAccess ): Record< string, AgentToolAny > {
	const files = withServerPaths( live.files );
	const cwd = live.path;
	const grep = createGrepTool( cwd );
	// pi would name a missing folder by the path it resolved, so this names it first.
	const mustExist = async ( folder: string, directory = false ) => {
		const type = await files.type( folder );
		if ( ! type || ( directory && type !== 'directory' ) ) {
			// With `ENOENT`, pi tries the path's other spellings.
			throw Object.assign(
				new Error( `${ type ? 'Not a directory' : 'Path not found' }: ${ serverPath( folder ) }` ),
				type ? {} : { code: 'ENOENT' }
			);
		}
		return true;
	};
	return {
		Read: createReadTool( cwd, {
			operations: {
				...checkedRead( files, false ),
				detectImageMimeType: async ( file ) => IMAGE_TYPES[ path.extname( file ).toLowerCase() ],
			},
		} ),
		Write: createWriteTool( cwd, {
			operations: {
				writeFile: ( file, content ) => files.write( file, content ),
				// Writing a file makes its folder.
				mkdir: async () => undefined,
			},
		} ),
		Edit: createEditTool( cwd, {
			operations: {
				...checkedRead( files, true ),
				writeFile: ( file, content ) => files.write( file, content ),
			},
		} ),
		Grep: {
			...grep,
			execute: async ( _toolCallId, params ) => {
				const output = await files.grep( {
					...params,
					limit: Math.max( 1, Math.floor( params.limit ?? GREP_LIMIT ) ),
				} );
				const text =
					output.length > GREP_MAX_CHARACTERS
						? `${ output.slice( 0, GREP_MAX_CHARACTERS ) }\n[Output truncated: narrow the search.]`
						: output;
				return {
					content: [ { type: 'text', text: text.trim() || 'No matches found' } ],
					details: undefined,
				};
			},
		},
		Glob: namingServerPaths(
			createFindTool( cwd, {
				operations: {
					exists: ( folder ) => mustExist( folder ),
					glob: ( pattern, folder, options ) => files.glob( pattern, folder, options ),
				},
			} )
		),
		Ls: namingServerPaths(
			createLsTool( cwd, {
				operations: {
					exists: ( folder ) => mustExist( folder, true ),
					stat: async ( file ) => {
						const type = await files.type( file );
						if ( ! type ) {
							throw new Error( `ENOENT: no such file or directory, stat '${ file }'` );
						}
						return { isDirectory: () => type === 'directory' };
					},
					readdir: ( folder ) => files.list( folder ),
				},
			} )
		),
	};
}
