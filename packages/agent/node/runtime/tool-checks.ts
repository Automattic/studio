/**
 * Studio's work around each tool call: the questions it asks first, the block
 * validation and pending work it waits for, the checks of what the call
 * changed on the sites, and the notes they leave on the result.
 */
import { assertToolCallAllowed } from '@studio/agent/node/tool-safety';
import { type AgentTool } from '@earendil-works/pi-agent-core';
import { type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { classicThemeQuestion } from '@studio/agent/node/block-theme';
import {
	blockEditorOf,
	opensWithBlock,
	type BlockValidationGate,
} from '@studio/agent/node/block-validation-gate';
import { validateBlocks } from '../block-validator';
import type { LiveSiteAccess } from '@studio/providers';
import { rewriteNotes } from '@studio/agent/node/file-rewrites';
import { describeStillOpen, type OpenProblems } from '@studio/agent/node/open-problems';
import { NO_CHANGES, type SiteChanges } from '@studio/agent/node/site-changes';
import { notesAfterCall, readFileText, type SiteNotes } from '@studio/agent/node/site-notes';
import { studioMessage, validationLines } from '@studio/agent/node/studio-message';
import { siteOfCall } from '@studio/agent/node/tools/utils';
import { declinedResult, describeDestructiveCall, type Confirmer } from './confirmation';
import {
	getEditedTexts,
	getIncompleteToolCallReason,
	getWrittenFile,
	getWrittenText,
	resolveToolPath,
	type StudioToolPayloadGuardState,
} from './tool-safety';
import type { FileViews } from './file-views';
import type { PendingWork } from './pending-work';
import type { SitePin } from './site-pin';
import type { Writers } from './writers';
import type { FormCheck } from '@studio/agent/node/form-check';
import type { RenderCheck } from '@studio/agent/node/render-check';
import type { StudioAgentHost } from '@studio/agent/node/host';
import type {
	CheckedToolOptions,
	StudioToolResultDetails,
} from '@studio/agent/node/tools/define-tool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AgentToolAny = AgentTool< any >;

// A shell command can put content on the site through WP-CLI.
const BLOCK_VALIDATION_GATED_TOOLS = new Set( [ 'Bash', 'take_screenshot', 'query_page' ] );
// pi's tools that change nothing on a site, so there is nothing to check after
// them. Studio's tools declare it (readOnlyHint, as MCP tool annotations do).
const READ_ONLY_TOOLS = new Set( [ 'Read', 'Grep', 'Glob', 'Ls' ] );

/**
 * The checks of what a call changed, run while the model reads its result and
 * decides on the next call: in the eval the model took 3s (median) after a
 * result, the checks 1.3s. Their notes go on the result of the call they
 * check, which the agent has them on from its next result (placeCallNotes),
 * or come at the end of the turn. Each call waits for them before it runs, so
 * every check sees the site as the call left it, a fix a check saves never
 * meets the next call's writes, and the next call's snapshot follows them.
 */
export class AfterChecks {
	private running: Promise< void > = Promise.resolve();
	// Their time by check, which the next call to return carries, as they
	// finish after the call they check has returned.
	private stagesMs: Record< string, number > = {};

	constructor( private readonly pendingWork: PendingWork ) {}

	async timed< T >( stage: string, check: () => Promise< T > ): Promise< T > {
		const from = Date.now();
		try {
			return await check();
		} finally {
			const key = `after ${ stage }`;
			this.stagesMs[ key ] = ( this.stagesMs[ key ] ?? 0 ) + Date.now() - from;
		}
	}

	takeStagesMs(): Record< string, number > {
		const taken = this.stagesMs;
		this.stagesMs = {};
		return taken;
	}

	// Each call's checks start once the checks before them are done: a check
	// that saves a fix reads and rewrites a file, as theme.json, that another
	// call's checks rewrite too, when the model makes calls in parallel.
	add( toolCallId: string, checks: () => Promise< string | undefined > ): void {
		this.pendingWork.add( this.now( checks ), [], undefined, toolCallId );
	}

	settle(): Promise< void > {
		return this.running;
	}

	/** Runs `check` once the checks before it are done, for its call to wait on. */
	now< T >( check: () => Promise< T > ): Promise< T > {
		const run = this.running.then( check );
		this.running = run.then(
			() => undefined,
			() => undefined
		);
		return run;
	}
}

export function toToolDefinition(
	host: StudioAgentHost,
	tool: AgentToolAny & CheckedToolOptions,
	payloadGuardState: StudioToolPayloadGuardState,
	pendingWork: PendingWork,
	blockValidationGate: BlockValidationGate,
	{
		confirm,
		live,
		sitePin,
		siteNotes,
		siteChanges,
		afterChecks,
		renderCheck,
		formCheck,
		openProblems,
		writers,
		fileViews,
	}: {
		confirm: Confirmer;
		live?: LiveSiteAccess;
		sitePin: SitePin;
		siteNotes: SiteNotes;
		siteChanges: SiteChanges;
		afterChecks: AfterChecks;
		// What renders the pages a call changed, unless another turn's calls do.
		renderCheck: RenderCheck | undefined;
		// What sends the forms on what the calls changed, as the turn ends.
		formCheck?: FormCheck;
		// The problems open on the sites, which a look at them repeats.
		openProblems?: OpenProblems;
		writers: Writers;
		fileViews: FileViews;
	}
): ToolDefinition {
	// This agent's work reports its notes: what Studio finds in what another
	// agent wrote reaches that one.
	const mine = ( file: string ) => writers.ofFile( file ) === pendingWork;
	const elsewhere = writers.elsewhere( pendingWork );
	return {
		name: tool.name,
		label: tool.label,
		description: tool.description,
		parameters: tool.parameters,
		prepareArguments: tool.prepareArguments,
		executionMode: tool.executionMode,
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			const incompleteToolCallReason = getIncompleteToolCallReason( payloadGuardState, toolCallId );
			if ( incompleteToolCallReason ) {
				throw new Error( incompleteToolCallReason );
			}
			await assertToolCallAllowed( tool.name, params, host, ( file ) =>
				resolveToolPath( file, host.sitesRoot )
			);
			// An irreversible call names its site in its own question, so it
			// needs no second one about which site it changes.
			const destructive = describeDestructiveCall( tool.name, params, live?.url );
			const crossSite = destructive
				? undefined
				: await sitePin.confirmationFor( tool.name, params );
			const writtenFile = live ? undefined : getWrittenFile( tool.name, params, host.sitesRoot );
			const declined = await confirm(
				destructive ??
					crossSite?.confirmation ??
					( writtenFile ? await classicThemeQuestion( writtenFile ) : undefined )
			);
			if ( declined ) {
				return declinedResult( declined );
			}
			crossSite?.allow();
			// Studio's own time on the call, from here: its checks before and after the tool runs.
			const checksStarted = Date.now();
			let ranMs = 0;
			// Studio's time by check, for a profile of where it goes.
			const checkStagesMs: Record< string, number > = {};
			const timeCheck = async < T >( stage: string, check: () => Promise< T > ): Promise< T > => {
				const from = Date.now();
				try {
					return await check();
				} finally {
					checkStagesMs[ stage ] = ( checkStagesMs[ stage ] ?? 0 ) + Date.now() - from;
				}
			};
			await timeCheck( 'previousChecks', () => afterChecks.settle() );
			const fileWriteRefusal =
				writtenFile &&
				( await siteNotes.beforeWrite( writtenFile, getWrittenText( tool.name, params ) ) );
			if ( fileWriteRefusal ) {
				throw new Error( fileWriteRefusal );
			}
			if ( writtenFile ) {
				writers.claim( pendingWork, writtenFile );
			}
			await timeCheck( 'pendingWork', async () => {
				if ( tool.settlesPendingWork ) {
					await pendingWork.settle();
				} else if ( ! tool.startsAtOnce ) {
					// A file written or edited is all such a call touches: markup naming
					// an image still being generated reads nothing of it.
					await pendingWork.settleFilesIn( writtenFile ?? params );
				}
			} );
			// Block markup written since the last check is validated before any
			// tool puts content on the site or renders it; any other call carries
			// the validations already done, so a problem is heard while the agent
			// is still writing, not when it first looks at the page.
			const validation = await timeCheck( 'blockValidation', () =>
				blockValidationGate.settle(
					BLOCK_VALIDATION_GATED_TOOLS.has( tool.name )
						? { mine }
						: { ready: true, except: writtenFile, mine }
				)
			);
			if ( validation.saved.length ) {
				siteChanges.stale();
			}
			const validationReport = validationLines( validation );
			// A screenshot is the agent looking at what it made: what it left open is said again there.
			const stillOpen =
				tool.name === 'take_screenshot'
					? describeStillOpen(
							( openProblems?.look() ?? [] ).filter(
								( problem ) => ! validation.problems.includes( problem )
							)
					  )
					: undefined;
			const checksChanges = ! (
				READ_ONLY_TOOLS.has( tool.name ) ||
				tool.annotations?.readOnlyHint ||
				tool.changesNoSite
			);
			if ( checksChanges ) {
				await timeCheck( 'siteChanges', () => siteChanges.begin().catch( () => undefined ) );
				await timeCheck( 'render', () =>
					Promise.all(
						sitePin.localSitePaths().map( ( sitePath ) => renderCheck?.seen( sitePath ) )
					)
				);
			}
			// A call that fails can still have changed content, as a shell
			// command does that exits non-zero after saving a page.
			const settled = async ( time: typeof timeCheck ) =>
				checksChanges
					? await time( 'siteChanges', () =>
							siteChanges.settle( elsewhere ).catch( () => NO_CHANGES )
					  )
					: NO_CHANGES;
			// The validation report was taken from the gate, so it rides on a failure too.
			const ranFrom = Date.now();
			const result = await tool
				.execute( toolCallId, params, signal, onUpdate )
				.finally( () => {
					ranMs = Date.now() - ranFrom;
				} )
				.catch( async ( error: unknown ) => {
					const changed = await settled( timeCheck );
					const report = studioMessage( 'notes', [
						...validationReport,
						// An Edit missing its text: where the file reads closest to it.
						tool.name === 'Edit' && writtenFile
							? fileViews.missedEdit(
									writtenFile,
									readFileText( writtenFile ),
									getEditedTexts( params )
							  )
							: undefined,
						...changed.summaries,
						...changed.problems,
					] );
					if ( ! report ) {
						throw error;
					}
					throw new Error(
						`${ error instanceof Error ? error.message : String( error ) }\n${ report }`
					);
				} );
			// The file as the tool left it, which is the text the agent holds.
			const written = writtenFile ? readFileText( writtenFile ) : undefined;
			if ( writtenFile ) {
				fileViews.saw( writtenFile, tool.name, written );
			}
			// What Studio fixes in the file goes on this result, so the agent's
			// next call starts from the file as Studio leaves it: one that edits
			// the text it wrote finds what Studio changed in it.
			const fixes = writtenFile
				? await timeCheck( 'fileFixes', () =>
						afterChecks.now( () => siteNotes.fixWrite( writtenFile ) )
				  )
				: [];
			const left = writtenFile ? readFileText( writtenFile ) : undefined;
			const fixNotes =
				writtenFile && written !== undefined && left !== undefined
					? [ ...fixes, ...rewriteNotes( writtenFile, written, left ) ]
					: fixes;
			if ( writtenFile ) {
				fileViews.told( writtenFile, written, left );
			}
			const readPath = tool.name === 'Read' && ( params as { path?: unknown } ).path;
			if ( typeof readPath === 'string' ) {
				const { offset, limit } = params as { offset?: unknown; limit?: unknown };
				const file = resolveToolPath( readPath, host.sitesRoot );
				// Part of a file leaves the whole the agent holds as it was, which
				// what changed since is told from.
				if ( ! offset && ! limit ) {
					fileViews.saw( file, 'Read', readFileText( file ) );
				}
			}
			if ( tool.name === 'site_create' ) {
				const name = String( ( params as { name?: unknown } ).name );
				await sitePin.created( name );
				const created = await host.sites
					.resolve( name )
					.then( ( site ) => site.path )
					.catch( () => undefined );
				if ( created ) {
					siteChanges.created( created );
					await renderCheck?.seen( created, { created: true } );
				}
			}
			const details = result.details as StudioToolResultDetails | undefined;
			if ( details?.pending ) {
				// What it writes as it finishes is no call's change.
				void details.pending.finally( () => siteChanges.stale() ).catch( () => undefined );
				pendingWork.add( details.pending, details.pendingFiles, details.pendingFolder );
				delete details.pending;
				delete details.pendingFiles;
				delete details.pendingFolder;
			}
			// The site a call names, or else the request's own, whose facts any
			// call can change, as a shell command installing a plugin does.
			if ( live && ( tool.name === 'Write' || tool.name === 'Edit' ) ) {
				const file = ( params as { path?: string } ).path;
				if ( file ) {
					const content = ( await live.files.read( file ) ).toString( 'utf8' );
					if ( opensWithBlock( content ) ) {
						const report = await validateBlocks( content, live.url, blockEditorOf( { file } ) );
						const fix = report.proposedFix;
						if (
							fix &&
							! fix.losses.length &&
							! fix.report.invalidBlocks &&
							fix.fixedContent !== content &&
							( await live.files.read( file ) ).toString( 'utf8' ) === content
						) {
							await live.files.write( file, fix.fixedContent );
							result.content.push( {
								type: 'text',
								text: 'Saved lossless block serialization from the live editor.',
							} );
						} else if ( report.error || report.invalidBlocks ) {
							result.content.push( {
								type: 'text',
								text:
									report.error ??
									`${ report.invalidBlocks } blocks are invalid in the live editor.`,
							} );
						}
					}
				}
			}
			const resultSite =
				( await siteOfCall( host, tool, params ) )?.path ?? sitePin.localRequestSite();
			const resultText = result.content
				.map( ( part ) => ( part.type === 'text' ? part.text : '' ) )
				.join( '\n' );
			const afterTime: typeof timeCheck = ( stage, check ) => afterChecks.timed( stage, check );
			afterChecks.add( toolCallId, async () => {
				// The files the agent holds as the call left them, for what the checks change in them.
				const held = fileViews.read();
				const changed = await settled( afterTime );
				if ( checksChanges ) {
					await afterTime( 'render', () =>
						Promise.all(
							sitePin
								.localSitePaths()
								.map( ( sitePath ) => renderCheck?.changed( sitePath, pendingWork ) )
						)
					);
					sitePin.localSitePaths().forEach( ( sitePath ) => formCheck?.changed( sitePath ) );
				}
				// The files the call wrote, by its file tool or otherwise, as a shell command does.
				const notes = await notesAfterCall(
					siteNotes,
					{
						changes: [ changed ],
						writtenFile,
						left,
						site: resultSite,
						resultText,
						requestText: JSON.stringify( params ),
					},
					afterTime
				);
				if ( writtenFile ) {
					fileViews.told( writtenFile, left, readFileText( writtenFile ) );
				}
				// What the checks changed in the other files the agent holds, as a
				// template part saved with a preset the page it wrote repeats; the
				// notes on the files the call wrote say what Studio changed in those.
				notes.push( ...fileViews.rewritesSince( held, [ writtenFile, ...changed.written ] ) );
				if ( checksChanges ) {
					// The fixes above saved: the next call starts from the sites as they leave them.
					siteChanges.afterChecks();
					// A verdict on the pages, once what the call changed is saved, as
					// copies of posts are: it holds only of the sites the call left.
					notes.push( ( await renderCheck?.takeReports() ) ?? '' );
				}
				return notes.filter( Boolean ).join( '\n' );
			} );
			// A write a check moves or rewrites, as a new page's file it publishes,
			// waits for it: the agent's next call would reach for the file it wrote.
			if ( tool.reportsChecks || ( writtenFile && siteChanges.rewritesWrite( writtenFile ) ) ) {
				await timeCheck( 'ownChecks', () => afterChecks.settle() );
			}
			// The checks of earlier calls, which go on those calls' results (see placeCallNotes).
			const callNotes = pendingWork.takeCallNotes( toolCallId );
			const reports = studioMessage( 'notes', [
				...fixNotes,
				...validationReport,
				stillOpen,
				pendingWork.takeReports(),
				// A call that changes the sites takes it once its checks have saved what it changed.
				checksChanges ? undefined : await renderCheck?.takeReports(),
			] );
			const timed = {
				...result,
				details: {
					...( result.details as object ),
					...( Object.keys( callNotes ).length && { callNotes } ),
					checksMs: Date.now() - checksStarted - ranMs,
					checkStagesMs: { ...checkStagesMs, ...afterChecks.takeStagesMs() },
					checkSourcesMs: {
						...( checksChanges && siteChanges.takeSourceMs() ),
						...Object.fromEntries(
							Object.entries( siteNotes.takeSourceMs() ).map( ( [ name, ms ] ) => [
								`notes ${ name }`,
								ms,
							] )
						),
					},
				},
			};
			return reports
				? { ...timed, content: [ ...result.content, { type: 'text', text: reports } ] }
				: timed;
		},
	};
}

// Every chunk of the CLI bundle sits next to `main.mjs`, so it is this
// module's sibling; `STUDIO_CLI_BIN` points elsewhere in development.
