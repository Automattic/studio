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
import type { LiveSiteAccess } from '@studio/providers';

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

/**
 * The file tools, as pi makes them, on a live site's server: Read, Write, Edit, Ls and Glob through
 * the site's file operations, and Grep, whose search pi always runs on this computer, on the server.
 * Paths resolve from the site's folder there. A read checks the file and a write makes its folder,
 * each in the one command it runs on the server, so pi's own checks before them do nothing.
 */
export function createLiveFileTools( live: LiveSiteAccess ): Record< string, AgentToolAny > {
	const { files } = live;
	const cwd = live.path;
	const readFile = async ( file: string, write = false ) =>
		Buffer.from( await files.read( file, write ) );
	const checked = async () => undefined;
	const grep = createGrepTool( cwd );
	return {
		Read: createReadTool( cwd, {
			operations: {
				readFile,
				access: checked,
				detectImageMimeType: async ( file ) => IMAGE_TYPES[ path.extname( file ).toLowerCase() ],
			},
		} ),
		Write: createWriteTool( cwd, {
			operations: {
				writeFile: ( file, content ) => files.write( file, content ),
				mkdir: checked,
			},
		} ),
		Edit: createEditTool( cwd, {
			operations: {
				readFile: ( file ) => readFile( file, true ),
				writeFile: ( file, content ) => files.write( file, content ),
				access: checked,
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
		Glob: createFindTool( cwd, {
			operations: {
				exists: async ( file ) => ( await files.type( file ) ) !== undefined,
				glob: ( pattern, folder, options ) => files.glob( pattern, folder, options ),
			},
		} ),
		Ls: createLsTool( cwd, {
			operations: {
				exists: async ( file ) => ( await files.type( file ) ) !== undefined,
				stat: async ( file ) => {
					const type = await files.type( file );
					if ( ! type ) {
						throw new Error( `ENOENT: no such file or directory, stat '${ file }'` );
					}
					return { isDirectory: () => type === 'directory' };
				},
				readdir: ( folder ) => files.list( folder ),
			},
		} ),
	};
}
