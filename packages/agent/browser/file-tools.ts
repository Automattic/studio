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
	applyReplacementsToOriginal,
	generateDiffString,
	normalizeToLF,
	prepareEditArguments,
	stripBom,
} from './edit-text';
import { byteLength, formatSize, MAX_BYTES, MAX_LINES, truncateHead } from './truncate';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { LiveSiteAccess } from '@studio/providers';

// The file tools Node takes from pi-coding-agent, on a live site's server, where pi's own can't
// load. Names, schemas, descriptions and results are pi's, so the agent sees the same tools in
// both: the tests run each call through both and compare.

const LS_LIMIT = 500;
const GLOB_LIMIT = 1000;
const GREP_LIMIT = 100;
const GLOB_IGNORE = [ '**/node_modules/**', '**/.git/**' ];
const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const IMAGE_TYPES: Record< string, string > = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
};

// The spellings of a path pi looks a file up by, in its order: as written, then the ones macOS gives
// names a model types otherwise, then both with plain spaces.
function spellingsOf( file: string ): string[] {
	const variants = ( name: string ) => {
		const decomposed = name.normalize( 'NFD' );
		return [
			name,
			name.replace( / (AM|PM)\./gi, '\u202F$1.' ),
			decomposed,
			name.replace( /'/g, '\u2019' ),
			decomposed.replace( /'/g, '\u2019' ),
		];
	};
	return [
		...new Set( [ ...variants( file ), ...variants( file.replace( UNICODE_SPACES, ' ' ) ) ] ),
	];
}

const isMissing = ( error: unknown ) =>
	error instanceof Error && 'code' in error && error.code === 'ENOENT';

// The output with pi's notices about what was left out, and the details the app gets.
function limited( lines: string[], notice: string | undefined, detail: Record< string, unknown > ) {
	const truncation = truncateHead( lines.join( '\n' ), Number.MAX_SAFE_INTEGER );
	const notices = notice ? [ notice ] : [];
	const details = notice ? { ...detail } : {};
	if ( truncation.truncated ) {
		notices.push( `${ formatSize( MAX_BYTES ) } limit reached` );
		Object.assign( details, { truncation } );
	}
	return {
		content: [
			{
				type: 'text' as const,
				text: truncation.content + ( notices.length ? `\n\n[${ notices.join( '. ' ) }]` : '' ),
			},
		],
		details: Object.keys( details ).length ? details : undefined,
	};
}

export function createFileTools(
	live: LiveSiteAccess,
	host: StudioAgentHost
): AnyStudioAgentTool[] {
	const { files } = live;
	const resolve = ( file: string ) => path.resolve( live.path, file );
	// What `look` finds at the first spelling of the path that names something.
	const find = async < T >( written: string, look: ( file: string ) => Promise< T > ) => {
		let missing: unknown;
		for ( const spelling of spellingsOf( written ) ) {
			const file = resolve( spelling );
			try {
				return { spelling, file, found: await look( file ) };
			} catch ( error ) {
				if ( ! isMissing( error ) ) {
					throw error;
				}
				missing ??= error;
			}
		}
		throw missing;
	};
	const mustExist = async ( folder: string ) => {
		const type = await files.type( folder );
		if ( ! type ) {
			throw Object.assign( new Error( `Path not found: ${ folder }` ), { code: 'ENOENT' } );
		}
		return type;
	};

	const read = defineTool(
		'Read',
		`Read the contents of a file. Supports text files and images (jpg, png, gif, webp, bmp). Images are sent as attachments. For text files, output is truncated to ${ MAX_LINES } lines or ${
			MAX_BYTES / 1024
		}KB (whichever is hit first). Use offset/limit for large files. When you need the full file, continue with offset until complete.`,
		{
			path: Type.String( { description: 'Path to the file to read (relative or absolute)' } ),
			offset: Type.Optional(
				Type.Number( { description: 'Line number to start reading from (1-indexed)' } )
			),
			limit: Type.Optional( Type.Number( { description: 'Maximum number of lines to read' } ) ),
		},
		async ( args ) => {
			const {
				spelling,
				file,
				found: bytes,
			} = await find( args.path, ( name ) => files.read( name ) );
			const mimeType = IMAGE_TYPES[ path.extname( file ).toLowerCase() ];
			if ( mimeType ) {
				return {
					content: [
						{ type: 'text', text: `Read image file ${ spelling } [${ mimeType }]` },
						{ type: 'image', data: toBase64( bytes ), mimeType },
					],
				};
			}
			const lines = toText( bytes ).split( '\n' );
			const start = args.offset ? Math.max( 0, args.offset - 1 ) : 0;
			const end =
				args.limit === undefined ? lines.length : Math.min( start + args.limit, lines.length );
			const truncation = truncateHead( lines.slice( start, end ).join( '\n' ) );
			if ( start >= lines.length ) {
				throw new Error(
					`Offset ${ args.offset } is beyond end of file (${ lines.length } lines total)`
				);
			}
			const shown = `Showing lines ${ start + 1 }-${ start + truncation.outputLines } of ${
				lines.length
			}`;
			const next = `Use offset=${ start + truncation.outputLines + 1 } to continue.`;
			if ( truncation.firstLineExceedsLimit ) {
				const size = formatSize( byteLength( lines[ start ] ) );
				return {
					content: [
						{
							type: 'text',
							text: `[Line ${ start + 1 } is ${ size }, exceeds ${ formatSize(
								MAX_BYTES
							) } limit. Use bash: sed -n '${
								start + 1
							}p' ${ spelling } | head -c ${ MAX_BYTES }]`,
						},
					],
					details: { truncation },
				};
			}
			if ( truncation.truncated ) {
				const limit =
					truncation.truncatedBy === 'lines' ? '' : ` (${ formatSize( MAX_BYTES ) } limit)`;
				return {
					content: [
						{ type: 'text', text: `${ truncation.content }\n\n[${ shown }${ limit }. ${ next }]` },
					],
					details: { truncation },
				};
			}
			return textResult(
				end < lines.length
					? `${ truncation.content }\n\n[${ lines.length - end } more lines in file. Use offset=${
							end + 1
					  } to continue.]`
					: truncation.content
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
			return textResult( `Successfully wrote to ${ args.path }` );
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
			if ( ! Array.isArray( args.edits ) || ! args.edits.length ) {
				throw new Error(
					'Edit tool input is invalid. edits must contain at least one replacement.'
				);
			}
			const {
				spelling,
				file,
				found: bytes,
			} = await find( args.path, ( name ) => files.read( name, true ) ).catch( ( error ) => {
				const reason =
					error instanceof Error && 'code' in error
						? `Error code: ${ error.code }`
						: String( error );
				throw new Error( `Could not edit file: ${ args.path }. ${ reason }.` );
			} );
			const { bom, text: content } = stripBom( toText( bytes ) );
			const normalized = normalizeToLF( content );
			const { baseContent, newContent, replacements } = applyEditsToNormalizedContent(
				normalized,
				args.edits,
				spelling
			);
			await files.write(
				file,
				bom +
					( content === normalized
						? newContent
						: applyReplacementsToOriginal( content, replacements ) )
			);
			const { diff, firstChangedLine } = generateDiffString( baseContent, newContent );
			return {
				content: [
					{
						type: 'text',
						text: `Successfully replaced ${ args.edits.length } block(s) in ${ spelling }.`,
					},
				],
				details: {
					diff,
					patch: generateUnifiedPatch( spelling, baseContent, newContent ),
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
			const { file: folder, found: type } = await find( args.path || '.', mustExist );
			const limit = Math.max( 1, Math.floor( args.limit ?? LS_LIMIT ) );
			if ( type !== 'directory' ) {
				throw new Error( `Not a directory: ${ folder }` );
			}
			const names = await files.list( folder ).catch( ( error: Error ) => {
				throw new Error( `Cannot read directory: ${ error.message }` );
			} );
			names.sort( ( a, b ) => a.toLowerCase().localeCompare( b.toLowerCase() ) );
			const types = await Promise.all(
				names.map( ( name ) => files.type( path.join( folder, name ) ) )
			);
			const entries: string[] = [];
			let limitReached = false;
			for ( const [ index, name ] of names.entries() ) {
				if ( entries.length >= limit ) {
					limitReached = true;
					break;
				}
				if ( types[ index ] ) {
					entries.push( types[ index ] === 'directory' ? `${ name }/` : name );
				}
			}
			if ( ! entries.length ) {
				return textResult( '(empty directory)' );
			}
			return limited(
				entries,
				limitReached
					? `${ limit } entries limit reached. Use limit=${ limit * 2 } for more`
					: undefined,
				{ entryLimitReached: limit }
			);
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Ls' ) }
	);

	const glob = defineTool(
		'Glob',
		'Search for files by glob pattern. Returns matching file paths relative to the search directory. Respects .gitignore. Output is truncated to 1000 results or 50KB (whichever is hit first).',
		{
			pattern: Type.String( {
				description:
					"Glob pattern relative to the search directory, e.g. 'src/**/*.ts'. Without '/', e.g. '*.ts', it matches file names at any depth",
			} ),
			path: Type.Optional(
				Type.String( { description: 'Directory to search in (default: current directory)' } )
			),
			limit: Type.Optional(
				Type.Number( { description: 'Maximum number of results (default: 1000)' } )
			),
		},
		async ( args ) => {
			const { file: folder } = await find( args.path || '.', mustExist );
			const limit = Math.max( 1, Math.floor( args.limit ?? GLOB_LIMIT ) );
			const matches = await files.glob( args.pattern, folder, {
				ignore: GLOB_IGNORE,
				limit: limit + 1,
			} );
			if ( ! matches.length ) {
				return textResult( 'No files found matching pattern' );
			}
			return limited(
				matches
					.slice( 0, limit )
					.map( ( match ) =>
						path.isAbsolute( match ) ? path.relative( folder, match ) : match
					),
				matches.length > limit ? `${ limit } results limit reached` : undefined,
				{ resultLimitReached: limit }
			);
		},
		{ annotations: READ_ONLY, ...getFileToolPrompt( 'Glob' ) }
	);

	const grep = defineTool(
		'Grep',
		'Search file contents for a pattern. Returns matching lines with file paths and line numbers. Respects .gitignore. Output is truncated to 100 matches or 50KB (whichever is hit first). Long lines are truncated to 500 chars.',
		{
			pattern: Type.String( { description: 'Search pattern (regex or literal string)' } ),
			path: Type.Optional(
				Type.String( {
					description: 'Directory or file to search (default: current directory)',
				} )
			),
			glob: Type.Optional(
				Type.String( {
					description:
						"Filter files by glob pattern relative to path, e.g. 'src/**/*.ts'. Without '/', e.g. '*.ts', it matches file names at any depth",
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
				output.length > MAX_BYTES
					? `${ output.slice( 0, MAX_BYTES ) }\n[Output truncated: narrow the search.]`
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
