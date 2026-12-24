import { sitePageUrl } from '@studio/agent/core/page-urls';
import { pageBrowser, type PageSignIn } from '@studio/agent/core/pages';
import { withTimeout } from '@studio/agent/core/tools/utils';
import type { Page } from 'playwright';

const BLOCK_EVALUATION_TIMEOUT_MS = 60_000;

interface BlockValidationResult {
	blockName: string;
	isValid: boolean;
	issues: string[];
	originalContent: string;
	expectedContent?: string;
}

export interface ValidationReportBase {
	totalBlocks: number;
	validBlocks: number;
	invalidBlocks: number;
	results: BlockValidationResult[];
	error?: string;
}

interface BlockFixProposal {
	fixedContent: string;
	report: ValidationReportBase;
}

export interface ValidationReport extends ValidationReportBase {
	proposedFix?: BlockFixProposal;
}

const EDITOR_LOAD_TIMEOUT_MS = 30_000;

// One page per site stays open on its block editor, so repeated validations
// don't navigate and load every block script again.
const editorPages = new Map< string, Promise< Page > >();

// An open block editor holds a few hundred megabytes of browser memory, so its
// page closes once the site has had no validation for this long.
const EDITOR_IDLE_CLOSE_MS = 2 * 60_000;
const editorUses = new Map<
	string,
	{ active: number; idleTimer?: ReturnType< typeof setTimeout > }
>();

function blocksRegistered(): boolean {
	try {
		// wp is set early as a global but wp.blocks is populated later, so every
		// level must be checked to avoid "Cannot read properties of undefined".
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const wp = ( window as any ).wp;
		return (
			wp &&
			wp.blocks &&
			typeof wp.blocks.getBlockTypes === 'function' &&
			wp.blocks.getBlockTypes().length > 0
		);
	} catch {
		return false;
	}
}

// Diagnostic info from the page, to help debug editor load failures.
async function describeEditorPage( page: Page ): Promise< string > {
	try {
		const info = await page.evaluate( () => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const wp = ( window as any ).wp;
			return {
				hasWp: typeof wp !== 'undefined',
				hasWpBlocks: !! ( wp && wp.blocks ),
				hasGetBlockTypes: !! ( wp && wp.blocks && typeof wp.blocks.getBlockTypes === 'function' ),
				blockTypeCount: wp?.blocks?.getBlockTypes?.()?.length ?? 0,
				title: document.title,
				bodyClasses: document.body?.className?.slice( 0, 200 ) ?? '',
			};
		} );
		return `url=${ page.url() }, title="${ info.title }", wp=${ info.hasWp }, wp.blocks=${
			info.hasWpBlocks
		}, getBlockTypes=${ info.hasGetBlockTypes }, blockTypes=${ info.blockTypeCount }, body="${
			info.bodyClasses
		}"`;
	} catch ( e ) {
		return `(diagnostics failed: ${ e instanceof Error ? e.message : String( e ) })`;
	}
}

// How the editor opens: a Studio site's by default.
interface EditorSite {
	signIn?: PageSignIn;
	siteCertificate?: boolean;
}

async function loadEditorPage(
	siteUrl: string,
	{ signIn = true, siteCertificate = true }: EditorSite
): Promise< Page > {
	const page = await pageBrowser().open(
		{ url: sitePageUrl( siteUrl, 'wp-admin/post-new.php' ), signIn },
		{ siteCertificate }
	);
	try {
		await page.waitForFunction( blocksRegistered, undefined, { timeout: EDITOR_LOAD_TIMEOUT_MS } );
	} catch ( error ) {
		const diag = await describeEditorPage( page );
		await page.close();
		throw new Error(
			`Block editor failed to load (${ diag }): ${
				error instanceof Error ? error.message : String( error )
			}`
		);
	}
	return page;
}

async function getEditorPage( siteUrl: string, site: EditorSite ): Promise< Page > {
	const cached = editorPages.get( siteUrl );
	if ( cached ) {
		const page = await cached.catch( () => undefined );
		if ( page && ! page.isClosed() ) {
			return page;
		}
		// Another call already replaced the closed page while this one waited.
		if ( editorPages.get( siteUrl ) !== cached ) {
			return getEditorPage( siteUrl, site );
		}
	}
	// Concurrent auto-logins overwrite each other's session tokens, so calls share one load.
	const loading = loadEditorPage( siteUrl, site );
	editorPages.set( siteUrl, loading );
	loading.catch( () => {
		if ( editorPages.get( siteUrl ) === loading ) {
			editorPages.delete( siteUrl );
		}
	} );
	return loading;
}

async function discardEditorPage( siteUrl: string ): Promise< void > {
	const cached = editorPages.get( siteUrl );
	editorPages.delete( siteUrl );
	const page = await cached?.catch( () => undefined );
	await page?.close().catch( () => {} );
}

// Keeps the site's editor page open while a validation runs. The returned
// function ends the hold; the page closes when no validation follows in time.
function holdEditorPage( siteUrl: string ): () => void {
	const use = editorUses.get( siteUrl ) ?? { active: 0 };
	editorUses.set( siteUrl, use );
	clearTimeout( use.idleTimer );
	use.active++;
	return () => {
		use.active--;
		if ( use.active > 0 ) {
			return;
		}
		use.idleTimer = setTimeout( () => {
			editorUses.delete( siteUrl );
			void discardEditorPage( siteUrl );
		}, EDITOR_IDLE_CLOSE_MS );
		// The timer must not keep a finished CLI command alive.
		( use.idleTimer as { unref?(): void } ).unref?.();
	};
}

/**
 * Validate WordPress block content using the site's own block editor in a
 * real browser.
 *
 * Navigates to `post-new.php` (which loads wp.blocks with all registered
 * blocks — core + plugins) and parses the content with `wp.blocks.parse()`,
 * reusing the parser's per-block verdict — the same save-function comparison
 * the Gutenberg editor performs on load. `wp.blocks.validateBlock()` is only
 * called on older WordPress versions whose parser does not report one.
 */
export async function validateBlocks(
	content: string,
	siteUrl: string,
	site: EditorSite = {}
): Promise< ValidationReport > {
	const release = holdEditorPage( siteUrl );
	try {
		const page = await getEditorPage( siteUrl, site );

		const evaluation = page.evaluate( ( html: string ) => {
			/* eslint-disable @typescript-eslint/no-explicit-any */
			const wpBlocks = ( window as any ).wp?.blocks;
			if ( ! wpBlocks ) {
				return {
					report: {
						totalBlocks: 0,
						validBlocks: 0,
						invalidBlocks: 0,
						results: [] as any[],
						error: 'wp.blocks is not available on this page.',
					},
				};
			}

			// Block validation logs console-style messages: a format string whose
			// %s / %o / %d placeholders take the arguments that follow it.
			function formatIssue( args: any[] ): string {
				const show = ( value: any ) =>
					typeof value === 'object' ? JSON.stringify( value ) : String( value );
				const rest = args.slice( 1 );
				const text = String( args[ 0 ] ?? '' ).replace( /%[sodif]/g, ( placeholder ) =>
					rest.length ? show( rest.shift() ) : placeholder
				);
				return [ text, ...rest.map( show ) ].join( ' ' ).slice( 0, 600 );
			}

			function extractIssues( validationIssues: any[] ): string[] {
				const issues: string[] = [];
				for ( const issue of validationIssues ) {
					if ( issue?.args ) {
						const msg = String( issue.args[ 0 ] || '' );
						// Skip the verbose "Block validation failed for `name`" summary —
						// the per-attribute messages that follow are more useful.
						if ( ! msg.startsWith( 'Block validation failed' ) ) {
							issues.push( formatIssue( issue.args ) );
						}
					}
				}
				return issues;
			}

			// Attributes in a block's comment delimiter that its type does not
			// declare (in its current or deprecated versions), or values outside a
			// declared enum. wp.blocks.parse drops both without a word, so they are
			// read from the raw delimiter.
			function attributeIssues( name: string, blockType: any, attrs: any ): string[] {
				const known = Object.assign(
					{},
					...[ ...( blockType.deprecated ?? [] ) ].reverse().map( ( v: any ) => v.attributes ),
					blockType.attributes
				);
				const issues: string[] = [];
				for ( const [ key, value ] of Object.entries( attrs ?? {} ) ) {
					const schema = known[ key ];
					if ( ! schema ) {
						issues.push( `"${ key }" is not an attribute of ${ name }, so WordPress ignores it.` );
					} else if ( Array.isArray( schema.enum ) && ! schema.enum.includes( value ) ) {
						issues.push(
							`${ JSON.stringify(
								value
							) } is not a value of ${ name }'s "${ key }", so WordPress ignores it.`
						);
					}
				}
				if ( issues.length ) {
					const attributes = Object.entries( blockType.attributes ?? {} )
						.filter( ( [ , schema ]: [ string, any ] ) => ! schema?.source )
						.map( ( [ key, schema ]: [ string, any ] ) =>
							Array.isArray( schema?.enum )
								? `${ key } (${ schema.enum
										.map( ( v: unknown ) => JSON.stringify( v ) )
										.join( ' | ' ) })`
								: key
						);
					issues.push( `${ name } attributes: ${ attributes.join( ', ' ) }.` );
				}
				return issues;
			}

			const rawParse = ( window as any ).wp?.blockSerializationDefaultParser?.parse;
			const rawName = ( raw: any ) =>
				raw?.blockName?.includes( '/' ) ? raw.blockName : `core/${ raw?.blockName }`;

			function validateContent( blockHtml: string ) {
				const blocks = wpBlocks.parse( blockHtml );
				const results: any[] = [];

				// `raw` is the block as written, from the default parser; it is
				// only checked when it is the same block type.
				function validateRecursive( block: any, raw?: any ) {
					if ( ! block.name ) {
						return;
					}
					if ( block.name === 'core/freeform' || block.name === 'core/missing' ) {
						return;
					}

					const blockType = wpBlocks.getBlockType( block.name );
					let issues: string[] = [];
					let isValid = true;
					let expectedContent: string | undefined;
					const sameBlock = rawName( raw ) === block.name;

					if ( ! blockType ) {
						isValid = false;
						issues.push(
							`Block type "${ block.name }" is not registered. ` +
								'It may require a plugin that is not active.'
						);
					} else if ( typeof block.isValid === 'boolean' ) {
						// The parser already ran the save-function comparison. Reuse its
						// verdict: it knows about blocks like core/html whose save returns
						// null and whose content lives in the raw inner HTML, which a
						// second validateBlock() call would wrongly flag as invalid.
						isValid = block.isValid;
						if ( ! isValid ) {
							issues = extractIssues( block.validationIssues || [] );
						}
					} else if ( typeof wpBlocks.validateBlock === 'function' ) {
						// validateBlock performs the save-function comparison.
						// Handle both return formats:
						//   WP 6.3+: { isValid: boolean, validationIssues: Array }
						//   Older:   [boolean, Array]
						const validationResult = wpBlocks.validateBlock( block, blockType );

						if ( Array.isArray( validationResult ) ) {
							isValid = validationResult[ 0 ];
							if ( ! isValid ) {
								issues = extractIssues( validationResult[ 1 ] || [] );
							}
						} else {
							isValid = validationResult.isValid;
							if ( ! isValid ) {
								issues = extractIssues( validationResult.validationIssues || [] );
							}
						}
					}

					if ( blockType && ! isValid ) {
						// Re-render expected HTML including inner blocks for comparison
						try {
							expectedContent = wpBlocks.getSaveContent(
								blockType,
								block.attributes,
								block.innerBlocks
							);
						} catch {
							// If re-rendering fails, skip expected content
						}
					}

					// After expectedContent: an ignored attribute changes no markup.
					const attributeProblems =
						blockType && sameBlock ? attributeIssues( block.name, blockType, raw.attrs ) : [];
					if ( attributeProblems.length ) {
						isValid = false;
						issues = [ ...issues, ...attributeProblems ];
					}

					results.push( {
						blockName: block.name,
						isValid,
						issues,
						originalContent: block.originalContent || '',
						expectedContent: isValid ? undefined : expectedContent,
					} );

					( block.innerBlocks ?? [] ).forEach( ( inner: any, i: number ) =>
						validateRecursive( inner, sameBlock ? raw.innerBlocks?.[ i ] : undefined )
					);
				}

				// Text between blocks is a raw entry without a name and a core/freeform
				// block, which is not checked; pair the rest in order.
				const rawBlocks = ( typeof rawParse === 'function' ? rawParse( blockHtml ) : [] ).filter(
					( raw: any ) => raw.blockName
				);
				blocks
					.filter( ( block: any ) => block.name !== 'core/freeform' )
					.forEach( ( block: any, i: number ) => validateRecursive( block, rawBlocks[ i ] ) );

				const validCount = results.filter( ( r: any ) => r.isValid ).length;
				return {
					blocks,
					report: {
						totalBlocks: results.length,
						validBlocks: validCount,
						invalidBlocks: results.length - validCount,
						results,
					},
				};
			}

			function normalizeBlock( block: any ): any {
				if ( ! block.name || block.name === 'core/freeform' || block.name === 'core/missing' ) {
					return block;
				}

				const blockType = wpBlocks.getBlockType( block.name );
				if ( ! blockType || typeof wpBlocks.createBlock !== 'function' ) {
					return block;
				}

				const fixedInnerBlocks = Array.isArray( block.innerBlocks )
					? block.innerBlocks.map( normalizeBlock )
					: [];

				// Re-creating a block the parser accepted can only lose content —
				// createBlock() drops the raw inner HTML of core/html, whose save
				// returns null — so keep it as parsed and only fix its children.
				if ( block.isValid === true ) {
					return { ...block, innerBlocks: fixedInnerBlocks };
				}

				try {
					return wpBlocks.createBlock(
						block.name,
						block.attributes,
						fixedInnerBlocks.length > 0 ? fixedInnerBlocks : undefined
					);
				} catch {
					return block;
				}
			}

			const initial = validateContent( html );

			if ( initial.report.invalidBlocks === 0 ) {
				return { report: initial.report };
			}

			const fixedBlocks = initial.blocks.map( normalizeBlock );
			const fixedContent = wpBlocks.serialize( fixedBlocks );

			if ( fixedContent === html ) {
				return { report: initial.report };
			}

			const fixed = validateContent( fixedContent );
			return {
				report: initial.report,
				proposedFix: {
					fixedContent,
					report: fixed.report,
				},
			};
			/* eslint-enable @typescript-eslint/no-explicit-any */
		}, content );
		const validation = await withTimeout(
			evaluation,
			BLOCK_EVALUATION_TIMEOUT_MS,
			'Evaluating blocks in the editor'
		);

		const report = validation.report as ValidationReport;

		if ( validation.proposedFix ) {
			report.proposedFix = {
				fixedContent: validation.proposedFix.fixedContent,
				report: validation.proposedFix.report as ValidationReportBase,
			};
		}

		return report;
	} catch ( error ) {
		// If navigation or evaluation failed, discard the cached page so the
		// next call gets a fresh one.
		await discardEditorPage( siteUrl );

		return {
			totalBlocks: 0,
			validBlocks: 0,
			invalidBlocks: 0,
			results: [],
			error: error instanceof Error ? error.message : String( error ),
		};
	} finally {
		release();
	}
}

interface BlockSpec {
	name: string;
	attributes: Record< string, unknown >;
	innerBlocks: BlockSpec[];
}

/** Block markup for the blocks, as the site's own block editor serializes them. */
export async function serializeBlocks(
	blocks: BlockSpec[],
	siteUrl: string,
	site: EditorSite = {}
): Promise< string > {
	const release = holdEditorPage( siteUrl );
	try {
		const page = await getEditorPage( siteUrl, site );
		return await withTimeout(
			page.evaluate( ( specs: BlockSpec[] ) => {
				/* eslint-disable @typescript-eslint/no-explicit-any */
				const wpBlocks = ( window as any ).wp.blocks;
				const create = ( spec: BlockSpec ): any =>
					wpBlocks.createBlock( spec.name, spec.attributes, spec.innerBlocks.map( create ) );
				return wpBlocks.serialize( specs.map( create ) ) as string;
				/* eslint-enable @typescript-eslint/no-explicit-any */
			}, blocks ),
			BLOCK_EVALUATION_TIMEOUT_MS,
			'Serializing blocks in the editor'
		);
	} catch ( error ) {
		await discardEditorPage( siteUrl );
		throw error;
	} finally {
		release();
	}
}
