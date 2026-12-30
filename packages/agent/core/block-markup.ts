import { diffWordsWithSpace } from 'diff';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { validateHtmlBlockPolicy } from './block-content-policy';
import { pageJobs } from './page-jobs';
import { generateUnifiedPatch } from './unified-patch';
import type { SiteAccess } from './site-access';

const THEME_MARKUP =
	/[\\/]wp-content[\\/]themes[\\/][^\\/]+[\\/](?:(?:templates|parts)[\\/].+\.html|patterns[\\/].+\.php)$/;
const BLOCK_OPEN = /^\s*wp:([a-z][\w/-]*)(?:\s|$)/;

export function isBlockMarkupFile( file: string, content: string ): boolean {
	return (
		THEME_MARKUP.test( file ) || /^\s*(?:<!--(?!\s*wp:)[\s\S]*?-->\s*)*<!--\s*wp:/.test( content )
	);
}

// Use delimiter offsets so neither untouched blocks nor the bytes between blocks are serialized.
function topLevelBlocks( content: string ) {
	const blocks: { start: number; end: number; markup: string; unclosed?: boolean }[] = [];
	const stack: string[] = [];
	let start = 0;
	for ( const token of content.matchAll( /<\?(?:php\b|=)[\s\S]*?(?:\?>|$)|<!--([\s\S]*?)-->/gi ) ) {
		const comment = token[ 1 ];
		if ( comment === undefined ) {
			continue;
		}
		const open = comment.match( BLOCK_OPEN );
		if ( open ) {
			if ( ! stack.length ) {
				start = token.index;
			}
			if ( ! /\/\s*$/.test( comment ) ) {
				stack.push( open[ 1 ] );
			}
		} else {
			const close = comment.match( /^\s*\/wp:([\w/-]+)\s*$/ );
			if ( ! close || close[ 1 ] !== stack.at( -1 ) ) {
				continue;
			}
			stack.pop();
		}
		if ( ! stack.length ) {
			const end = token.index + token[ 0 ].length;
			blocks.push( { start, end, markup: content.slice( start, end ) } );
		}
	}
	// An unclosed block is not a safe replacement range. Keep it for reporting only.
	if ( stack.length ) {
		blocks.push( { start, end: content.length, markup: content.slice( start ), unclosed: true } );
	}
	return blocks;
}

function visibleText( markup: string ): string {
	function text( node: DefaultTreeAdapterTypes.Node ): string {
		if ( ! ( 'childNodes' in node ) ) {
			return 'value' in node ? node.value : '';
		}
		const tag = 'tagName' in node ? node.tagName : '';
		if (
			[ 'script', 'style', 'template' ].includes( tag ) ||
			( 'attrs' in node && node.attrs.some( ( attr ) => attr.name === 'hidden' ) )
		) {
			return '';
		}
		const inner = node.childNodes.map( text ).join( '' );
		return /^(?:br|p|div|h[1-6]|li|tr|td|th|ul|ol|figure|figcaption|section|article|blockquote|pre|table)$/.test(
			tag
		)
			? ` ${ inner } `
			: inner;
	}
	return text( parseFragment( markup ) ).replace( /\s+/g, ' ' ).trim();
}

function preview( text: string ) {
	return text.length > 500 ? `${ text.slice( 0, 500 ) }…` : text;
}

const EDITOR_FIX_PATCH_MAX_CHARS = 3000;
const EDITOR_FIX_MAX_CLASSES = 40;

function classCounts( markup: string ): Map< string, number > {
	const counts = new Map< string, number >();
	for ( const [ , value ] of markup.matchAll( /\sclass="([^"]*)"/g ) ) {
		for ( const name of value.split( /\s+/ ).filter( Boolean ) ) {
			counts.set( name, ( counts.get( name ) ?? 0 ) + 1 );
		}
	}
	return counts;
}

function classesGained( before: Map< string, number >, after: Map< string, number > ): string {
	const names = [ ...after ]
		.filter( ( [ name, count ] ) => count > ( before.get( name ) ?? 0 ) )
		.map( ( [ name ] ) => name );
	return (
		names.slice( 0, EDITOR_FIX_MAX_CLASSES ).join( ', ' ) +
		( names.length > EDITOR_FIX_MAX_CLASSES ? ', …' : '' )
	);
}

// A long diff of an applied fix is mostly how the editor spells block attributes.
// CSS depends on the class names, so those stand in for it. A proposed fix is
// shown in full, because the diff is the only copy of it.
function describeEditorFix(
	label: string,
	content: string,
	fixed: string,
	applied: boolean
): string {
	const patch = generateUnifiedPatch( label, content, fixed );
	if ( ! applied || patch.length <= EDITOR_FIX_PATCH_MAX_CHARS ) {
		return `Review the diff for CSS selector changes.\n${ patch }`;
	}
	const before = classCounts( content );
	const after = classCounts( fixed );
	const added = classesGained( before, after );
	const removed = classesGained( after, before );
	const classes = [
		added && `Classes added: ${ added }.`,
		removed && `Classes removed: ${ removed }.`,
	]
		.filter( Boolean )
		.join( ' ' );
	return `The diff is ${
		patch.length
	} characters, too long to show: most of it is how the editor writes block attributes. ${
		classes || 'No class names changed.'
	} Check your CSS selectors against these, and read the saved markup if you need the rest.`;
}

/** Validate new or changed top-level blocks, applying fixes only within their source ranges. */
export async function reviewBlockMarkup(
	site: SiteAccess,
	label: string,
	content: string,
	previous = '',
	{ applyFix = true, reportSuccess = false } = {}
): Promise< { content: string; notes: string[] } > {
	const unchanged = new Map< string, number >();
	for ( const { markup } of topLevelBlocks( previous ) ) {
		unchanged.set( markup, ( unchanged.get( markup ) ?? 0 ) + 1 );
	}
	const changed = topLevelBlocks( content ).filter( ( { markup } ) => {
		const count = unchanged.get( markup ) ?? 0;
		unchanged.set( markup, Math.max( count - 1, 0 ) );
		return count === 0;
	} );
	const policy = changed.flatMap( ( { markup, start } ) =>
		validateHtmlBlockPolicy( markup ).invalidHtmlBlocks.map(
			( block ) =>
				`- line ${
					content.slice( 0, start ).split( '\n' ).length + block.line - 1
				}: ${ block.issues.join( '; ' ) }\n  Content: ${ preview( block.content ) }`
		)
	);
	if ( policy.length ) {
		return {
			content,
			notes: [
				`${ label }: HTML block policy: ${
					policy.length
				} invalid core/html block(s). Rewrite them as editable core or plugin blocks. Editor validation was skipped.\n${ policy.join(
					'\n'
				) }`,
			],
		};
	}

	const notes: string[] = [];
	let offset = 0;
	let fixed = '';
	const validate = ( markup: string ) =>
		pageJobs.validateBlocks( markup, site.url, {
			signIn: site.signIn,
			siteCertificate: site.siteCertificate,
		} );
	// The browser may be elsewhere, so ask about all of them at once: usually they are all valid.
	const closed = changed.filter( ( block ) => ! block.unclosed );
	const together =
		closed.length > 1
			? await validate( closed.map( ( { markup } ) => markup ).join( '\n\n' ) )
			: undefined;
	const allValid = together && ! together.error && together.invalidBlocks === 0;
	for ( const { start, end, markup, unclosed } of changed ) {
		const block = markup.match( /^<!--\s*wp:([^\s]+)/ )?.[ 1 ];
		const location = `${ label }: ${ block } (line ${
			content.slice( 0, start ).split( '\n' ).length
		})`;
		if ( unclosed ) {
			notes.push( `${ location }: invalid block; close the block with its matching delimiter.` );
			continue;
		}
		if ( allValid ) {
			continue;
		}
		const report = together?.error ? together : await validate( markup );
		if ( report.error ) {
			notes.push( `${ label }: block validation could not run: ${ report.error }` );
			break;
		}
		if ( report.invalidBlocks === 0 ) {
			continue;
		}
		const proposal = report.proposedFix;
		if ( proposal && ! proposal.report.error && proposal.report.invalidBlocks === 0 ) {
			const before = visibleText( markup );
			const after = visibleText( proposal.fixedContent );
			if ( before === after ) {
				if ( ! /<\?(?:php\b|=)/i.test( markup ) ) {
					fixed += content.slice( offset, start ) + proposal.fixedContent;
					offset = end;
					continue;
				}
				notes.push(
					`${ location }: editor fix not applied to PHP-backed markup; preserve the dynamic output when repairing this block.`
				);
			} else {
				const removed = diffWordsWithSpace( before, after, { timeout: 100 } )
					?.filter( ( part ) => part.removed )
					.map( ( part ) => part.value.trim() )
					.filter( Boolean );
				notes.push(
					`${ location }: invalid block; editor fix not applied because it changes or drops visible text.\n  Written: ${ JSON.stringify(
						preview( before )
					) }\n  Fix would keep: ${ JSON.stringify( preview( after ) ) }${
						removed?.length
							? `\n  Text the fix would remove: ${ preview( removed.join( ' … ' ) ) }`
							: ''
					}`
				);
			}
		}
		notes.push(
			`${ location }: invalid block; fix the markup to match what the editor saves.${ report.results
				.filter( ( result ) => ! result.isValid )
				.map(
					( result ) =>
						`\n  - ${ result.blockName }: ${ result.issues.join( '; ' ) }${
							result.expectedContent === undefined
								? ''
								: `\n    Expected: ${ preview( result.expectedContent ) }\n    Actual: ${ preview(
										result.originalContent
								  ) }`
						}`
				)
				.join( '' ) }`
		);
	}
	fixed += content.slice( offset );
	if ( fixed !== content ) {
		notes.push(
			`${ label }: editor serialization ${
				applyFix ? 'fix applied' : 'fix proposed'
			}. ${ describeEditorFix( label, content, fixed, applyFix ) }`
		);
	} else if ( ( reportSuccess || changed.length ) && ! notes.length ) {
		notes.push(
			`${ label }: ${ changed.length } block(s) checked. No editor serialization fixes needed.`
		);
	}
	return { content: fixed, notes };
}
