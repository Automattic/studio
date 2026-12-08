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

// The files a command names, for a tool that runs one.
const ATTACHED_FILES = 'files';
const MAX_ATTACHED_FILES = 16;

// A tool's arguments for a client that sends files: each argument that names a file by its
// path also takes the file itself, and a tool that runs a command takes the files it names.
export function withFileArguments( tool: AnyStudioAgentTool ): TSchema {
	const parameters = tool.parameters as TSchema & { properties: Record< string, TSchema > };
	const files = Object.entries( tool.fileArguments ?? {} );
	if ( ! files.length && ! tool.attachedFilesIn ) {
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
			...( tool.attachedFilesIn
				? {
						[ ATTACHED_FILES ]: {
							type: 'array',
							description: `Files that \`${ tool.attachedFilesIn }\` names by their file name, for a client that sends files. Example: "plugin install my-plugin.zip --activate" with a file named my-plugin.zip.`,
							maxItems: MAX_ATTACHED_FILES,
							items: fileInputSchema(),
						},
				  }
				: {} ),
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

// A file a call sends, and what puts the path it was saved at into the tool's arguments.
interface SentFile {
	label: string;
	accept?: string[];
	file: FileInput;
	place: ( args: Record< string, unknown >, filePath: string ) => Record< string, unknown >;
}

const escapeRegExp = ( text: string ) => text.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );

// A command with the path of a file where it names the file, as an argument of its own or as
// the value of an option. Quoted when the path has a space and the command did not quote it.
function nameInCommand( command: string, fileName: string, filePath: string ): string | undefined {
	const named = new RegExp( `(^|[\\s"'=])${ escapeRegExp( fileName ) }(?=$|[\\s"'])`, 'g' );
	if ( ! named.test( command ) ) {
		return undefined;
	}
	return command.replace( named, ( _match, before: string ) => {
		const quoted = before === '"' || before === "'";
		return before + ( /\s/.test( filePath ) && ! quoted ? `"${ filePath }"` : filePath );
	} );
}

function sentFiles( tool: AnyStudioAgentTool, args: Record< string, unknown > ): SentFile[] {
	const inPlaceOfPaths = Object.entries( tool.fileArguments ?? {} ).flatMap(
		( [ name, { accept } ] ): SentFile[] => {
			const file = args[ name ];
			return typeof file === 'object' && file !== null
				? [
						{
							label: name,
							accept,
							file: file as FileInput,
							place: ( placed, filePath ) => ( { ...placed, [ name ]: filePath } ),
						},
				  ]
				: [];
		}
	);
	const command = tool.attachedFilesIn;
	const attached = command ? ( args[ ATTACHED_FILES ] as FileInput[] | undefined ) ?? [] : [];
	const names = attached.map( ( file ) => safeName( file.name ) );
	if ( new Set( names ).size !== names.length || attached.some( ( file ) => ! file.name ) ) {
		throw new FileInputError( 'Each file needs a name of its own, which the command uses.' );
	}
	return [
		...inPlaceOfPaths,
		...attached.map( ( file, index ): SentFile => {
			const fileName = names[ index ];
			return {
				label: fileName,
				file,
				place: ( placed, filePath ) => {
					const named = nameInCommand( String( placed[ command! ] ), fileName, filePath );
					if ( named === undefined ) {
						throw new FileInputError(
							`The command does not name the file ${ fileName }. Use its file name where the command takes a path.`
						);
					}
					return { ...placed, [ command! ]: named };
				},
			};
		} ),
	];
}

/**
 * Saves the files a call sends and puts the path of each in the tool's arguments, so the tool
 * runs as if the client had named files on this computer. `dispose` removes them once the tool
 * is done.
 */
export async function receiveFiles(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >
): Promise< ReceivedFiles > {
	const sent = sentFiles( tool, args );
	const { [ ATTACHED_FILES ]: _attached, ...rest } = args;
	const toolArgs = tool.attachedFilesIn ? rest : args;
	if ( ! sent.length ) {
		return { args: toolArgs, describe: ( text ) => text, dispose: async () => {} };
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
	for ( const { label, accept, file } of sent ) {
		const fileName = safeName( file.name ).toLowerCase();
		if ( accept && ! accept.some( ( extension ) => fileName.endsWith( extension ) ) ) {
			throw new FileInputError(
				`${ label } must be a file of one of these types: ${ accept.join( ', ' ) }.`
			);
		}
	}

	const decoded = sent.map( ( entry ) => ( {
		...entry,
		bytes: decode( entry.file, entry.label ),
	} ) );
	const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-mcp-files-' ) );
	const dispose = () => fs.rm( directory, { recursive: true, force: true } );
	try {
		const paths = await Promise.all(
			decoded.map( async ( { file, bytes }, index ) => {
				// A folder per file, so that two files of one name do not meet.
				const folder = path.join( directory, String( index ) );
				await fs.mkdir( folder );
				const filePath = path.join( folder, safeName( file.name ) );
				await fs.writeFile( filePath, bytes );
				return filePath;
			} )
		);
		return {
			args: sent.reduce(
				( placed, { place }, index ) => place( placed, paths[ index ] ),
				toolArgs
			),
			describe: ( text ) =>
				paths.reduce(
					( described, filePath ) => described.split( filePath ).join( path.basename( filePath ) ),
					text
				),
			dispose,
		};
	} catch ( error ) {
		await dispose();
		throw error;
	}
}
