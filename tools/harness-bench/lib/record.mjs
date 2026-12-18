// Turns one eval-runner result (plus the shim's sidecar lines, for a CLI)
// into one trial result of countable numbers, in the shape of lib/schema.mjs.
import { DEFAULT_EFFORT } from './config.mjs';
import { modelCost } from './cost.mjs';
import { variantKey } from './plan.mjs';
import { RECORD_SCHEMA_VERSION } from './schema.mjs';
import { scoreOutcome } from './score.mjs';
import { mcpServerOf } from './shim.mjs';

// MCP tool calls by server: studio (the Studio MCP), bench_images (the bench's
// image tool), and any other.
export function mcpCalls( toolCalls = [] ) {
	const out = { studio: 0, images: 0, other: 0 };
	for ( const call of toolCalls ) {
		const server = mcpServerOf( call );
		if ( ! server ) continue;
		if ( server === 'studio' ) out.studio++;
		else if ( server === 'bench_images' ) out.images++;
		else out.other++;
	}
	return out;
}

// WordPress's own first content, there before the agent did anything.
const DEFAULT_CONTENT = new Set( [ 'page:sample-page', 'post:hello-world' ] );

// Items (pages, posts, templates, theme files) the run made itself.
function ownItems( detail = [] ) {
	return detail.filter( ( item ) => ! DEFAULT_CONTENT.has( `${ item.kind }:${ item.slug }` ) );
}

// The agent ended its run on a question to the user: a question tool, or a
// last message that asks for a reply. Nobody answers in a benchmark run.
function endedOnQuestion( result ) {
	if ( ( result.questions ?? [] ).length ) return true;
	const last = String( ( result.textSegments ?? [] ).at( -1 ) ?? '' ).trim();
	if ( ! last ) return false;
	if (
		/\breply with\b|\bpick (one|a|an)\b|\bwhich (one|look|option|design)\b[^.]*\?/i.test( last )
	)
		return true;
	return /\?\s*(\*\*)?\s*$/.test( last.split( /\n\s*\n/ ).at( -1 ) );
}

export function toolCounts( toolCalls = [] ) {
	const out = {};
	for ( const call of toolCalls ) {
		const name =
			call.name === 'call_mcp_tool'
				? `mcp__${ call.input?.ServerName }__${ call.input?.ToolName }`
				: call.name;
		out[ name ] = ( out[ name ] ?? 0 ) + 1;
	}
	return out;
}

const sum = ( list, pick ) => list.reduce( ( total, item ) => total + ( pick( item ) ?? 0 ), 0 );

// `trial` is a planned trial (lib/plan.mjs); `result` the eval runner's result.
export function buildRecord( {
	trial,
	job,
	result,
	sidecar = [],
	wallMs,
	startedAt,
	host = { kind: 'local' },
} ) {
	const isStudio = trial.agent === 'studio';
	const usage = result.usage ?? {};
	const toolEvents = result.toolEvents ?? [];
	const agentMs = isStudio
		? sum( result.turnDurationsMs ?? [], ( ms ) => ms ) || null
		: sum( sidecar, ( line ) => line.wallMs ) || null;
	let modelRequests = null;
	if ( isStudio ) modelRequests = result.numTurns ?? null;
	else if (
		sidecar.length &&
		sidecar.every( ( line ) => typeof line.modelRequests === 'number' )
	) {
		modelRequests = sum( sidecar, ( line ) => line.modelRequests );
	}
	const modelReported = isStudio ? result.model ?? null : sidecar.at( -1 )?.modelReported ?? null;
	const blocks = result.outcome && ! result.outcome.error ? scoreOutcome( result.outcome ) : null;
	const problems = [];
	if ( result.error ) problems.push( result.error );
	if ( result.errorMessage ) problems.push( result.errorMessage );
	if ( result.timedOut ) problems.push( 'timed out' );
	if ( result.outcome?.error ) problems.push( `outcome: ${ result.outcome.error }` );
	const noSite = Boolean( blocks && blocks.sitesCreated === 0 );
	if ( noSite ) problems.push( 'no site created' );
	// A site with no pages, posts or templates of the run's own is not a built
	// site. When the agent stopped there to ask the user something, say so.
	const noContent = Boolean(
		blocks && blocks.sitesCreated > 0 && ownItems( blocks.detail ).length === 0
	);
	if ( noContent && endedOnQuestion( result ) ) problems.push( 'stopped to ask the user' );
	else if ( noContent ) problems.push( 'site has no content' );
	// Studio falls back to its default model when it doesn't know an id,
	// without a word, so a mismatch makes the run unfit to compare.
	const requested = trial.model.id;
	const modelMismatch = Boolean(
		modelReported && requested && ! modelReported.includes( requested )
	);
	if ( modelMismatch )
		problems.push( `model mismatch: asked ${ requested }, got ${ modelReported }` );
	const tokens = {
		input: usage.input ?? 0,
		output: usage.output ?? 0,
		cacheRead: usage.cacheRead ?? 0,
		cacheWrite: usage.cacheWrite ?? 0,
		total: usage.totalTokens ?? 0,
	};
	// Studio versions before the eval runner took a thinking level report none
	// and run at Studio's default; the CLIs' shims always pass the effort on.
	const effortApplied = isStudio ? result.thinking ?? DEFAULT_EFFORT : trial.effort;
	const effortMismatch = effortApplied !== trial.effort;
	if ( effortMismatch )
		problems.push( `effort mismatch: asked ${ trial.effort }, ran at ${ effortApplied }` );
	const toolCalls = result.toolCalls ?? [];
	return {
		schema: RECORD_SCHEMA_VERSION,
		trialId: trial.id,
		job,
		at: new Date( startedAt ?? Date.now() ).toISOString(),
		task: { id: trial.task.id, hash: trial.task.hash ?? null },
		model: { key: trial.model.key, requested, reported: modelReported },
		agent: { id: trial.agent, mcp: Boolean( trial.mcp ), version: null },
		studio: { ...trial.studio },
		variant: variantKey( trial ),
		effort: { requested: trial.effort, applied: effortApplied },
		attempt: trial.attempt,
		host,
		success:
			Boolean( result.success ) && ! modelMismatch && ! effortMismatch && ! noSite && ! noContent,
		timedOut: Boolean( result.timedOut ),
		problems,
		time: { wallMs: wallMs ?? null, agentMs },
		tokens,
		cost: modelCost( trial.model.prices, tokens ),
		rawUsage: isStudio ? null : sidecar.map( ( line ) => line.rawUsage ),
		modelRequests,
		tools: {
			calls: toolCalls.length,
			errors: toolEvents.filter( ( event ) => event.isError ).length,
			byName: toolCounts( toolCalls ),
			mcp: mcpCalls( toolCalls ),
		},
		blocks: blocks && {
			sitesCreated: blocks.sitesCreated,
			items: blocks.items,
			pages: blocks.pages,
			blocks: blocks.blocks,
			invalidBlocks: blocks.invalidBlocks,
			validPct: blocks.validPct,
			classicPct: blocks.classicPct,
			classicTheme: blocks.classicTheme,
		},
		blockDetail: blocks?.detail ?? null,
		images: null,
		imageGen: null,
		site: null,
		screenshots: null,
		sitesKept: [],
		files: {
			evalResult: 'eval-result.json',
			session: result.sessionFile ?? null,
			sidecar: isStudio ? null : 'sidecar.jsonl',
			cliStream: isStudio ? null : 'cli-stream.jsonl',
			imageLog: 'images.jsonl',
			sites: 'sites',
		},
	};
}

// The first harness-bench (before it moved into the Studio repo) wrote flat
// records with a model "pair" and a "side". Old results stay readable.
const OLD_AGENT = { claude: 'claude-code', agy: 'antigravity', codex: 'codex', studio: 'studio' };

export function upgradeRecord( record, models = {} ) {
	if ( record.schema === RECORD_SCHEMA_VERSION ) return record;
	const agent = record.side === 'studio' ? 'studio' : OLD_AGENT[ record.harness ] ?? record.harness;
	const studio = {
		ref: record.studioCommit ? record.studioCommit.slice( 0, 8 ) : 'unknown',
		sha: record.studioCommit ?? null,
	};
	const effort = record.effort ?? DEFAULT_EFFORT;
	return {
		schema: RECORD_SCHEMA_VERSION,
		trialId: record.runId,
		job: record.batch ?? 'unknown',
		at: record.at,
		task: { id: record.prompt, hash: null },
		model: {
			key: record.pair,
			requested: record.modelRequested,
			reported: record.modelReported ?? null,
		},
		agent: { id: agent, mcp: Boolean( record.mcp ), version: record.cliVersion ?? null },
		studio,
		variant: variantKey( { agent, mcp: Boolean( record.mcp ), effort, studio } ),
		effort: { requested: effort, applied: effort },
		attempt: record.repeat ?? 1,
		host: record.host ?? { kind: 'local' },
		success: Boolean( record.success ),
		timedOut: Boolean( record.timedOut ),
		problems: record.problems ?? [],
		time: { wallMs: record.wallMs ?? null, agentMs: record.agentMs ?? null },
		tokens: record.tokens,
		cost: record.cost ?? modelCost( models[ record.pair ]?.prices, record.tokens ),
		rawUsage: record.rawUsage ?? null,
		modelRequests: record.modelRequests ?? null,
		tools: {
			calls: record.toolCalls ?? 0,
			errors: record.toolErrors ?? 0,
			byName: record.toolsByName ?? {},
			mcp: record.mcpCalls ?? { studio: 0, images: 0, other: 0 },
		},
		blocks: record.blocks ?? null,
		blockDetail: record.blockDetail ?? null,
		images: record.images ?? null,
		imageGen: record.imageGen ?? null,
		site: record.site ?? null,
		screenshots: null,
		sitesKept: record.sitesKept ?? [],
		files: { evalResult: 'result.json', session: record.sessionFile ?? null, sites: 'sites' },
		upgradedFrom: 1,
	};
}
