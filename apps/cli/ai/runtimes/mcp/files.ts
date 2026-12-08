import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AnyStudioAgentTool } from '@studio/agent/node';
import type { TSchema } from 'typebox';

// The MCP File Uploads extension, an experimental draft:
// https://github.com/modelcontextprotocol/experimental-ext-file-uploads
// A client sends a file in a tool call in place of the path of one. Only inline: the draft lets
// a server on stdio take a file out of band at an https address alone, and Studio has none.
export const FILES_EXTENSION_ID = 'io.modelcontextprotocol/files';

// The largest total size of the files in one call, before base64.
const MAX_INLINE_BYTES = 32 * 1024 * 1024;

export const FILES_CAPABILITY = { maxInlineBytes: MAX_INLINE_BYTES };

// A file as the extension sends it (`FileInput`).
interface FileInput {
	id: string;
	name?: string;
	mimeType: string;
	size: number;
	digest?: { algorithm: 'sha-256'; value: string };
	data?: string;
}

const fileInputSchema = ( accept?: string[] ) => ( {
	type: 'object',
	description: 'The file itself, for a client that sends files.',
	'x-mcp-file': { ...( accept ? { accept } : {} ), maxSize: MAX_INLINE_BYTES },
	properties: {
		id: { type: 'string', minLength: 1, maxLength: 128 },
		name: { type: 'string' },
		mimeType: { type: 'string' },
		size: { type: 'integer', minimum: 0 },
		digest: {
			type: 'object',
			properties: { algorithm: { const: 'sha-256' }, value: { type: 'string' } },
			required: [ 'algorithm', 'value' ],
		},
		data: { type: 'string' },
	},
	required: [ 'id', 'mimeType', 'size' ],
} );

// A tool's arguments, where each one that names a file by its path also takes the file itself.
export function withFileArguments( tool: AnyStudioAgentTool ): TSchema {
	const parameters = tool.parameters as TSchema & { properties: Record< string, TSchema > };
	const files = Object.entries( tool.fileArguments ?? {} );
	if ( ! files.length ) {
		return parameters;
	}
	return {
		...parameters,
		properties: {
			...parameters.properties,
			...Object.fromEntries(
				files.map( ( [ name, { accept } ] ) => [
					name,
					{ anyOf: [ parameters.properties[ name ], fileInputSchema( accept ) ] },
				] )
			),
		},
	};
}

// Why a file was not taken. Its message is for the agent.
export class FileInputError extends Error {}

// The name to save a file under: its base name, which cannot leave the folder it goes in.
function safeName( name = '' ): string {
	const base = name.split( /[/\\]/ ).pop() ?? '';
	return ! base || base === '.' || base === '..' ? 'file' : base;
}

function decode( file: FileInput, label: string ): Buffer {
	if ( file.size === 0 ) {
		return Buffer.alloc( 0 );
	}
	if ( file.data === undefined ) {
		throw new FileInputError(
			`${ label } has no data. This server takes a file only in the call itself, as base64 in \`data\`, up to ${ MAX_INLINE_BYTES } bytes; give the path of a larger file instead.`
		);
	}
	const isBase64 = file.data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test( file.data );
	const bytes = isBase64 ? Buffer.from( file.data, 'base64' ) : undefined;
	if ( ! bytes || bytes.length !== file.size ) {
		throw new FileInputError( `${ label } is not ${ file.size } bytes of base64 data.` );
	}
	const digest = createHash( 'sha256' ).update( bytes ).digest( 'base64url' );
	if ( file.digest && file.digest.value !== digest ) {
		throw new FileInputError( `${ label } does not match its digest.` );
	}
	return bytes;
}

interface ReceivedFiles {
	args: Record< string, unknown >;
	// A tool's answer with the name of each file in place of the path it was saved at, which
	// is gone once the tool is done.
	describe: ( text: string ) => string;
	dispose: () => Promise< void >;
}

/**
 * Saves the files a call sends and puts the path of each in its argument, so the tool runs as
 * if the client had named files on this computer. `dispose` removes them once the tool is done.
 */
export async function receiveFiles(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >
): Promise< ReceivedFiles > {
	const sent = Object.entries( tool.fileArguments ?? {} ).flatMap( ( [ name, { accept } ] ) => {
		const file = args[ name ];
		return typeof file === 'object' && file !== null
			? [ { name, accept, file: file as FileInput } ]
			: [];
	} );
	if ( ! sent.length ) {
		return { args, describe: ( text ) => text, dispose: async () => {} };
	}

	if ( new Set( sent.map( ( { file } ) => file.id ) ).size !== sent.length ) {
		throw new FileInputError( 'Each file needs an id of its own.' );
	}
	// Checked before any file is decoded: base64 is four characters for every three bytes.
	const encoded = sent.reduce( ( total, { file } ) => total + ( file.data?.length ?? 0 ), 0 );
	const declared = sent.reduce( ( total, { file } ) => total + file.size, 0 );
	if ( Math.max( declared, ( encoded * 3 ) / 4 - 2 ) > MAX_INLINE_BYTES ) {
		throw new FileInputError(
			`The files are over ${ MAX_INLINE_BYTES } bytes in total. Give the path of a larger file instead.`
		);
	}
	for ( const { name, accept, file } of sent ) {
		const fileName = safeName( file.name ).toLowerCase();
		if ( accept && ! accept.some( ( extension ) => fileName.endsWith( extension ) ) ) {
			throw new FileInputError(
				`${ name } must be a file of one of these types: ${ accept.join( ', ' ) }.`
			);
		}
	}

	const saved = sent.map( ( entry ) => ( { ...entry, bytes: decode( entry.file, entry.name ) } ) );
	const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-mcp-files-' ) );
	const dispose = () => fs.rm( directory, { recursive: true, force: true } );
	try {
		const paths = await Promise.all(
			saved.map( async ( { name, file, bytes }, index ) => {
				// A folder per file, so that two files of one name do not meet.
				const folder = path.join( directory, String( index ) );
				await fs.mkdir( folder );
				const filePath = path.join( folder, safeName( file.name ) );
				await fs.writeFile( filePath, bytes );
				return [ name, filePath ] as const;
			} )
		);
		return {
			args: { ...args, ...Object.fromEntries( paths ) },
			describe: ( text ) =>
				paths.reduce(
					( described, [ , filePath ] ) =>
						described.split( filePath ).join( path.basename( filePath ) ),
					text
				),
			dispose,
		};
	} catch ( error ) {
		await dispose();
		throw error;
	}
}
