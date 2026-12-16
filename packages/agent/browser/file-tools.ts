import { Type } from 'typebox';
import { toBase64, toText } from '@studio/agent/core/bytes';
import { getFileToolPrompt } from '@studio/agent/core/file-tool-prompts';
import {
	bindTool,
	defineTool,
	LOCAL_OVERWRITE,
	READ_ONLY,
	type AnyStudioAgentTool,
} from '@studio/agent/core/tools/define-tool';
import { posixPath as path } from '@studio/agent/core/posix-path';
import { textResult } from '@studio/agent/core/tools/utils';
import { generateUnifiedPatch } from '@studio/agent/core/unified-patch';
import {
	applyEditsToNormalizedContent,
	detectLineEnding,
	generateDiffString,
	normalizeToLF,
	prepareEditArguments,
	restoreLineEndings,
	stripBom,
} from './edit-text';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { LiveSiteAccess } from '@studio/providers';

// The file tools Node takes from pi-coding-agent, on a live site's server, where pi's own can't
// load. Names, schemas and descriptions are pi's, so the agent sees the same tools in both.

const READ_MAX_LINES = 2000;
const MAX_OUTPUT_BYTES = 50 * 1024;
const LS_LIMIT = 500;
const GLOB_LIMIT = 1000;
const GREP_LIMIT = 100;
const GLOB_IGNORE = [ '**/node_modules/**', '**/.git/**' ];
const IMAGE_TYPES: Record< string, string > = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp',
	bmp: 'image/bmp',
};

// Truncates output past pi's limit, saying so.
function bounded( lines: string[], limitNote = 'Output truncated at 50KB.' ): string {
	let size = 0;
	const kept: string[] = [];
	for ( const line of lines ) {
		size += line.length + 1;
		if ( size > MAX_OUTPUT_BYTES ) {
			return `${ kept.join( '\n' ) }\n\n[${ limitNote }]`;
		}
		kept.push( line );
	}
	return kept.join( '\n' );
}

export function createFileTools(
	live: LiveSiteAccess,
	host: StudioAgentHost,
	{ visionEnabled = true } = {}
): AnyStudioAgentTool[] {
	const { files } = live;
	const resolve = ( file: string | undefined ) =>
		path.resolve( live.path, ( file ?? '.' ).replace( /^@/, '' ) );
	const readText = async ( file: string, write = false ) => {
		await files.check( file, write );
		return toText( await files.read( file ) );
	};

	const read = defineTool(
		'Read',
		'Read the contents of a file. Supports text files and images (jpg, png, gif, webp, bmp). Images are sent as attachments. For text files, output is truncated to 2000 lines or 50KB (whichever is hit first). Use offset/limit for large files. When you need the full file, continue with offset until complete.',
		{
			path: Type.String( { description: 'Path to the file to read (relative or absolute)' } ),
			offset: Type.Optional(
				Type.Number( { description: 'Line number to start reading from (1-indexed)' } )
			),
			limit: Type.Optional( Type.Number( { description: 'Maximum number of lines to read' } ) ),
		},
		async ( args ) => {
			const file = resolve( args.path );
			const imageType = IMAGE_TYPES[ path.extname( file ).slice( 1 ).toLowerCase() ];
			if ( imageType && visionEnabled ) {
				const bytes = await files.read( file );
				return { content: [ { type: 'image', data: toBase64( bytes ), mimeType: imageType } ] };
			}
			const lines = ( await readText( file ) ).split( '\n' );
			const start = Math.max( 0, ( args.offset ?? 1 ) - 1 );
			const end = Math.min( lines.length, start + ( args.limit ?? READ_MAX_LINES ) );
			const body = bounded(
				lines.slice( start, end ),
				'Output truncated at 50KB. Use offset to continue.'
			);
			return textResult(
				end < lines.length
					? `${ body }\n\n[Showing lines ${ start + 1 }-${ end } of ${ lines.length }. Use offset=${
							end + 1
					  } to continue.]`
					: body
			);
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Read' ) }
	);

	const write = defineTool(
		'Write',
		"Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.",
		{
			path: Type.String( { description: 'Path to the file to write (relative or absolute)' } ),
			content: Type.String( { description: 'Content to write to the file' } ),
		},
		async ( args ) => {
			await files.write( resolve( args.path ), args.content );
			return textResult( `Successfully wrote ${ args.content.length } bytes to ${ args.path }` );
		},
		{ annotations: LOCAL_OVERWRITE, ...getFileToolPrompt( 'Write' ) }
	);

	const edit = defineTool(
		'Edit',
		'Edit a single file using exact text replacement. Every edits[].oldText must match a unique, non-overlapping region of the original file. If two changes affect the same block or nearby lines, merge them into one edit instead of emitting overlapping edits. Do not include large unchanged regions just to connect distant changes.',
		{
			path: Type.String( { description: 'Path to the file to edit (relative or absolute)' } ),
			edits: Type.Array(
				Type.Object( {
					oldText: Type.String( {
						description:
							'Exact text for one targeted replacement. It must be unique in the original file and must not overlap with any other edits[].oldText in the same call.',
					} ),
					newText: Type.String( { description: 'Replacement text for this targeted edit.' } ),
				} ),
				{
					description:
						'One or more targeted replacements. Each edit is matched against the original file, not incrementally. Do not include overlapping or nested edits. If two changes touch the same block or nearby lines, merge them into one edit instead.',
				}
			),
		},
		async ( args ) => {
			const file = resolve( args.path );
			const { bom, text: content } = stripBom( await readText( file, true ) );
			const ending = detectLineEnding( content );
			const { baseContent, newContent } = applyEditsToNormalizedContent(
				normalizeToLF( content ),
				args.edits,
				args.path
			);
			await files.write( file, bom + restoreLineEndings( newContent, ending ) );
			const { diff, firstChangedLine } = generateDiffString( baseContent, newContent );
			return {
				content: [
					{
						type: 'text',
						text: `Successfully replaced ${ args.edits.length } block(s) in ${ args.path }.`,
					},
				],
				details: {
					diff,
					patch: generateUnifiedPatch( args.path, baseContent, newContent ),
					firstChangedLine,
				},
			};
		},
		{ annotations: LOCAL_OVERWRITE, ...getFileToolPrompt( 'Edit' ) }
	);

	const ls = defineTool(
		'Ls',
		"List directory contents. Returns entries sorted alphabetically, with '/' suffix for directories. Includes dotfiles. Output is truncated to 500 entries or 50KB (whichever is hit first).",
		{
			path: Type.Optional(
				Type.String( { description: 'Directory to list (default: current directory)' } )
			),
			limit: Type.Optional(
				Type.Number( { description: 'Maximum number of entries to return (default: 500)' } )
			),
		},
		async ( args ) => {
			const folder = resolve( args.path );
			const names = await files.list( folder );
			const entries = (
				await Promise.all(
					names.map( async ( name ) =>
						( await files.type( path.join( folder, name ) ) ) === 'directory' ? `${ name }/` : name
					)
				)
			).sort( ( a, b ) => a.toLowerCase().localeCompare( b.toLowerCase() ) );
			const limit = args.limit ?? LS_LIMIT;
			const shown = bounded( entries.slice( 0, limit ) );
			return textResult(
				entries.length > limit
					? `${ shown }\n\n[${ limit } entries limit reached. Use limit=${ limit * 2 } for more.]`
					: shown || '(empty directory)'
			);
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Ls' ) }
	);

	const glob = defineTool(
		'Glob',
		'Search for files by glob pattern. Returns matching file paths relative to the search directory. Output is truncated to 1000 results or 50KB (whichever is hit first).',
		{
			pattern: Type.String( {
				description: "Glob pattern to match files, e.g. '*.ts', '**/*.json', or 'src/**/*.spec.ts'",
			} ),
			path: Type.Optional(
				Type.String( { description: 'Directory to search in (default: current directory)' } )
			),
			limit: Type.Optional(
				Type.Number( { description: 'Maximum number of results (default: 1000)' } )
			),
		},
		async ( args ) => {
			const limit = args.limit ?? GLOB_LIMIT;
			const matches = await files.glob( args.pattern, resolve( args.path ), {
				ignore: GLOB_IGNORE,
				limit: limit + 1,
			} );
			if ( ! matches.length ) {
				return textResult( 'No files found matching pattern' );
			}
			const shown = bounded( matches.slice( 0, limit ) );
			return textResult(
				matches.length > limit
					? `${ shown }\n\n[${ limit } results limit reached. Refine the pattern or use limit=${
							limit * 2
					  } for more.]`
					: shown
			);
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Glob' ) }
	);

	const grep = defineTool(
		'Grep',
		'Search file contents for a pattern. Returns matching lines with file paths and line numbers. Output is truncated to 100 matches or 50KB (whichever is hit first). Long lines are truncated to 500 chars.',
		{
			pattern: Type.String( { description: 'Search pattern (regex or literal string)' } ),
			path: Type.Optional(
				Type.String( {
					description: 'Directory or file to search (default: current directory)',
				} )
			),
			glob: Type.Optional(
				Type.String( {
					description: "Filter files by glob pattern, e.g. '*.ts' or '**/*.spec.ts'",
				} )
			),
			ignoreCase: Type.Optional(
				Type.Boolean( { description: 'Case-insensitive search (default: false)' } )
			),
			literal: Type.Optional(
				Type.Boolean( {
					description: 'Treat pattern as literal string instead of regex (default: false)',
				} )
			),
			context: Type.Optional(
				Type.Number( {
					description: 'Number of lines to show before and after each match (default: 0)',
				} )
			),
			limit: Type.Optional(
				Type.Number( { description: 'Maximum number of matches to return (default: 100)' } )
			),
		},
		async ( args ) => {
			const output = await files.grep( {
				...args,
				limit: Math.max( 1, Math.floor( args.limit ?? GREP_LIMIT ) ),
			} );
			const text =
				output.length > MAX_OUTPUT_BYTES
					? `${ output.slice( 0, MAX_OUTPUT_BYTES ) }\n[Output truncated: narrow the search.]`
					: output;
			return textResult( text.trim() || 'No matches found' );
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Grep' ) }
	);

	return [
		bindTool( read, host ),
		// pi's loop runs a message's tool calls in parallel; two writes to one file
		// would race and lose one, so file changes run one at a time.
		{ ...bindTool( write, host ), executionMode: 'sequential' },
		{
			...bindTool( edit, host ),
			prepareArguments: prepareEditArguments,
			executionMode: 'sequential',
		},
		bindTool( grep, host ),
		bindTool( glob, host ),
		bindTool( ls, host ),
	] as AnyStudioAgentTool[];
}
