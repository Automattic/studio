// The shape of one trial's result: <job>/trials/<trial>/result.json, and one
// line of the job's results.jsonl.
// `npm -w @studio/harness-bench run schema` writes it as JSON Schema
// (schema/trial-result.schema.json) for anyone reading results outside this tool.
import { z } from 'zod';

export const RECORD_SCHEMA_VERSION = 2;

const count = z.number().int().nonnegative();
const num = z.number().nullable();

const tokens = z.object( {
	input: count,
	output: count,
	cacheRead: count,
	cacheWrite: count,
	total: count,
} );

const blocks = z
	.object( {
		sitesCreated: count,
		items: count,
		pages: count,
		blocks: count,
		invalidBlocks: count,
		validPct: num,
		classicPct: num,
		classicTheme: z.boolean(),
	} )
	.nullable();

export const trialResult = z
	.object( {
		schema: z.literal( RECORD_SCHEMA_VERSION ),
		trialId: z.string(),
		job: z.string(),
		at: z.string().describe( 'When the trial started, ISO 8601' ),
		task: z.object( {
			id: z.string(),
			hash: z
				.string()
				.nullable()
				.describe(
					"First 12 hex of the instruction's SHA-256: trials compare only on the same text"
				),
		} ),
		model: z.object( {
			key: z.string().describe( "The model's key in bench.config.json" ),
			requested: z.string(),
			reported: z.string().nullable().describe( 'The model the agent says answered' ),
		} ),
		agent: z.object( {
			id: z.enum( [ 'studio', 'claude-code', 'codex', 'antigravity' ] ),
			mcp: z.boolean().describe( 'The Studio MCP server was added to the CLI' ),
			version: z.string().nullable().describe( "The CLI's --version; null for Studio" ),
		} ),
		studio: z.object( {
			ref: z.string().describe( 'What was asked for: local, a branch, tag, #PR or commit' ),
			sha: z.string().nullable(),
			dirty: z
				.boolean()
				.optional()
				.describe( 'local only: uncommitted changes in apps/ or packages/' ),
		} ),
		variant: z.string().describe( 'agent[+mcp]:effort@studio: what the report compares' ),
		effort: z.object( {
			requested: z.string(),
			applied: z
				.string()
				.nullable()
				.describe( 'What the agent ran at; older Studio versions run at medium whatever is asked' ),
		} ),
		attempt: count,
		host: z.object( { kind: z.enum( [ 'local', 'modal' ] ) } ).passthrough(),
		success: z.boolean(),
		timedOut: z.boolean(),
		problems: z.array( z.string() ),
		time: z.object( {
			wallMs: num.describe( 'The whole trial, site set-up and outcome capture included' ),
			agentMs: num.describe(
				'Studio: first request to last reply. A CLI: the life of its process'
			),
		} ),
		tokens,
		cost: z.object( { usd: z.number(), weightedTokens: count } ).nullable(),
		modelRequests: num.describe( 'null when the agent does not report it (Codex)' ),
		tools: z.object( {
			calls: count,
			errors: count,
			byName: z.record( z.string(), count ),
			mcp: z.object( { studio: count, images: count, other: count } ),
		} ),
		blocks,
		blockDetail: z.array( z.record( z.string(), z.unknown() ) ).nullable(),
		images: z.record( z.string(), z.unknown() ).nullable(),
		imageGen: z.record( z.string(), z.unknown() ).nullable(),
		site: z
			.record( z.string(), z.unknown() )
			.nullable()
			.describe( 'Site quality numbers (measure)' ),
		screenshots: z
			.object( {
				pages: z.array(
					z.object( {
						site: z.string(),
						path: z.string(),
						desktop: z.string().nullable(),
						mobile: z.string().nullable(),
					} )
				),
				error: z.string().optional(),
			} )
			.nullable(),
		sitesKept: z.array( z.string() ),
		files: z
			.record( z.string(), z.string().nullable() )
			.describe( 'Paths inside the trial folder' ),
	} )
	.passthrough();
