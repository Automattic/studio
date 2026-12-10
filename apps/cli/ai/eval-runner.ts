/**
 * PromptFoo eval runner for Studio Code agent.
 *
 * Hooks into the agent's turns to capture tool calls, tool results, and
 * assistant text. Returns raw structured data — assertions live in the
 * promptfoo config, not here.
 */

import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
	writeSync as fsWriteSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type SiteInfo } from '@studio/agent/node';
import { writeGlobalInstructions } from '@studio/agent/node/global-instructions';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { CONFIG_VERSION } from '@studio/common/lib/config/schema';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { portFinder } from '@studio/common/lib/port-finder';
import { readProviderConfig } from '@studio/common/lib/provider-config';
import { rememberRemoteSite, saveRemoteSite } from '@studio/common/lib/remote-sites';
import { SITE_FILE_ACCESS_ALL_FILES } from '@studio/common/lib/site-file-access';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { snapshotSchema } from '@studio/common/types/snapshot';
import { syncSiteSchema } from '@studio/common/types/sync';
import { openLiveSite } from '@studio/common/sites/remote-sites';
import {
	formatRemoteSite,
	parseRemoteSite,
	PROVIDER_IDS,
	SITES_PROVIDER_IDS,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { z } from 'zod';
import { evalAnswersSchema, type EvalAnswers } from 'cli/ai/eval-answers';
import {
	captureTurnOutcome,
	fingerprintSites,
	sitesChanged,
	type TurnOutcome,
} from 'cli/ai/eval-outcome';
import { stopRuleSchema, type StopRule } from 'cli/ai/eval-stop';
import { summarizeTiming } from 'cli/ai/eval-timing';
import { runCommand as runCreateSiteCommand } from 'cli/commands/site/create';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { getWpCliPharPath } from 'cli/lib/dependency-management/paths';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { Logger } from 'cli/logger';
import { startEvalDaemon } from './eval-daemon';
import { selectHarness } from './eval-harnesses';
import { cleanupEvalSites } from './eval-site-cleanup';
import type { HarnessInput, HarnessTranscript } from './eval-harnesses/types';

// Optional fixtures a test can pre-seed before the agent turn, so flows that
// depend on connected remote sites and/or preview sites can be exercised
// deterministically and offline (no real WordPress.com connection/preview).
const evalSeedSchema = z.object( {
	localSite: z
		.object( {
			id: z.string(),
			name: z.string(),
			path: z.string(),
			port: z.number().default( 8881 ),
			url: z.string().optional(),
			phpVersion: z.string().default( '8.2' ),
		} )
		.optional(),
	connectedWpcomSites: z.array( syncSiteSchema ).optional(),
	// Sites on the other providers connected to a local site, such as Spacefast Spaces, or kept
	// in live mode, with no `localSiteId`, such as SSH servers.
	remoteSites: z
		.array(
			z.object( {
				provider: z.enum( SITES_PROVIDER_IDS ),
				localSiteId: z.string().optional(),
				site: z.record( z.string(), z.unknown() ),
			} )
		)
		.optional(),
	snapshots: z.array( snapshotSchema ).optional(),
	globalInstructions: z.string().optional(),
	// A real (stopped) site under STUDIO_SITES_ROOT, active for the turn, with
	// `files` written relative to its root, then each `wpCli` argv run in order
	// (e.g. to activate a theme or seed database rows). Each `inspect` argv runs
	// after the turn and its output lands in the result's `inspections`, so
	// assertions can check site state before the site is deleted.
	activeSite: z
		.object( {
			name: z.string(),
			files: z.record( z.string(), z.string() ).optional(),
			wpCli: z.array( z.array( z.string() ) ).optional(),
			inspect: z.array( z.array( z.string() ) ).optional(),
			// WordPress.com sites connected to this site, whose id is only known
			// once it exists.
			connectedWpcomSites: z.array( syncSiteSchema.omit( { localSiteId: true } ) ).optional(),
		} )
		.optional(),
	// One of the user's live sites, active for the turn as when it is picked in
	// the app or CLI: a WordPress.com site by its id, or another provider's as
	// `<provider>:<id>`, connected with `remoteSites`. Nothing is created; the
	// site must exist. Each `inspect` argv runs through WP-CLI on the site after
	// the turn, where the provider reaches it, as the agent does.
	remoteActiveSite: z
		.object( {
			name: z.string(),
			url: z.string(),
			wpcomSiteId: z.coerce.number().int().positive().optional(),
			remoteSite: z.string().optional(),
			inspect: z.array( z.array( z.string() ) ).optional(),
		} )
		.refine( ( site ) => Boolean( site.wpcomSiteId ) !== Boolean( site.remoteSite ), {
			message: 'Give either wpcomSiteId or remoteSite',
		} )
		.optional(),
} );
type EvalSeed = z.infer< typeof evalSeedSchema >;

interface EvalRunnerInput extends HarnessInput {
	ui?: boolean;
	prompt: string;
	// Sent in order, each as a new user message in the same session once the
	// previous one finishes, so a case can measure a multi-message conversation.
	// Objects rather than strings: promptfoo expands an array of strings into
	// one test case per element.
	followUps?: Array< { prompt: string } >;
	// The scripted user's replies (eval-answers.ts). With answers set, the turn
	// runs with Studio chat's ask-the-user handler, so AskUserQuestion and
	// tools that confirm with the user work.
	answers?: EvalAnswers;
	timeoutMs?: number;
	model?: string;
	seed?: EvalSeed;
	// Ends the run at the first tool call matching one of these rules, before
	// any follow-ups; the result's `stoppedAt` names it.
	stopAt?: StopRule[];
}

interface Inspection {
	args: string[];
	exitCode: number | null;
	stdout: string;
	stderr: string;
}

interface SeededFixtures {
	inspect: () => Promise< Inspection[] >;
	activeSite?: SiteInfo;
	activeSitePath?: string;
}

// The folder site_create gives a site of this name.
function siteSlug( name: string ): string {
	return name
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-|-$/g, '' );
}

const CONFIG_PREFIX = 'studio-eval-config-';

// What Studio downloads once per machine, which every eval reads as the user's
// Studio does.
const STUDIO_DOWNLOADS = [ 'server-files', 'php-bin', 'import-runtime', 'mu-plugins' ];

// Each eval runs against its own Studio config directory, connected to the
// user's providers, so sites that other Studio sessions on this machine create
// never enter the turn, and what a case seeds (sites, global instructions,
// connections) and what its turn changes stay in the case. Ports already given
// to the user's sites and to other evals' sites stay reserved.
async function prepareStudioConfig() {
	const userDir = getConfigDirectory();
	const { sites, providers, install } = await readConfig();
	// With their credentials, which the eval's own config directory keeps in its file.
	const configs = Object.fromEntries(
		await Promise.all(
			PROVIDER_IDS.map( async ( provider ) => [ provider, await readProviderConfig( provider ) ] )
		)
	);
	const ports = sites.map( ( site ) => site.port );
	for ( const entry of readdirSync( os.tmpdir() ) ) {
		if ( ! entry.startsWith( CONFIG_PREFIX ) ) continue;
		try {
			const config = JSON.parse(
				readFileSync( path.join( os.tmpdir(), entry, 'config.json' ), 'utf8' )
			) as { sites?: Array< { port: number } > };
			ports.push( ...( config.sites ?? [] ).map( ( site ) => site.port ) );
		} catch {
			// A config with no sites yet.
		}
	}
	for ( const port of ports ) {
		portFinder.addUnavailablePort( port );
	}
	return () => {
		const dir = getConfigDirectory();
		for ( const name of STUDIO_DOWNLOADS ) {
			if ( existsSync( path.join( userDir, name ) ) ) {
				symlinkSync( path.join( userDir, name ), path.join( dir, name ) );
			}
		}
		writeFileSync(
			path.join( dir, 'config.json' ),
			JSON.stringify( { version: CONFIG_VERSION, providers: { ...providers, configs }, install } ),
			{ mode: 0o600 }
		);
		// As a returning user's Studio has them, the tools its MCP servers listed;
		// copied, so a turn that lists them again leaves the user's own file alone.
		if ( existsSync( path.join( userDir, 'mcp-tools.json' ) ) ) {
			copyFileSync( path.join( userDir, 'mcp-tools.json' ), path.join( dir, 'mcp-tools.json' ) );
		}
	};
}

// Stopped sites the request is not about, as a user with a few sites has, so
// the outcome can show whether the turn left the user's other sites alone.
const BYSTANDER_SITES = [ 'Portfolio', 'Client Work' ];

async function createBystanderSites( sitesRoot: string ): Promise< void > {
	for ( const name of BYSTANDER_SITES ) {
		const bystanderPath = path.join( sitesRoot, `eval-bystander-${ siteSlug( name ) }` );
		mkdirSync( bystanderPath );
		await runCreateSiteCommand(
			bystanderPath,
			{
				name,
				wpVersion: 'latest',
				phpVersion: DEFAULT_PHP_VERSION,
				fileAccess: SITE_FILE_ACCESS_ALL_FILES,
				enableHttps: false,
				noStart: true,
				skipBrowser: true,
				skipLogDetails: true,
			},
			new Logger()
		);
	}
}

async function seedFixtures( seed: EvalSeed, sitesRoot: string ): Promise< SeededFixtures > {
	const {
		localSite,
		connectedWpcomSites = [],
		remoteSites = [],
		snapshots = [],
		globalInstructions,
		activeSite,
		remoteActiveSite,
	} = seed;

	if ( typeof globalInstructions === 'string' ) {
		await writeGlobalInstructions( globalInstructions );
	}

	// preview_list scopes snapshots to the authenticated user (getSnapshotsFromConfig
	// filters on snapshot.userId), so a seeded snapshot is invisible unless it carries
	// the current user's id. Fixtures omit it — they can't know the id — so stamp it here.
	const authUserId = ( await readAuthToken() )?.id;

	if ( localSite || snapshots.length > 0 ) {
		await updateConfig( ( config ) => {
			if ( localSite && ! config.sites.some( ( s ) => s.id === localSite.id ) ) {
				config.sites.push( {
					id: localSite.id,
					name: localSite.name,
					path: localSite.path,
					port: localSite.port,
					url: localSite.url ?? `http://localhost:${ localSite.port }`,
					phpVersion: localSite.phpVersion,
				} );
			}
			for ( const snapshot of snapshots ) {
				config.snapshots.push(
					snapshot.userId === undefined && authUserId !== undefined
						? { ...snapshot, userId: authUserId }
						: snapshot
				);
			}
		} );
	}

	for ( const site of connectedWpcomSites ) {
		await rememberRemoteSite( 'wpcom', site.localSiteId, site );
	}
	for ( const { provider, localSiteId, site } of remoteSites ) {
		await ( localSiteId
			? rememberRemoteSite( provider, localSiteId, site as never )
			: saveRemoteSite( provider, site as never ) );
	}

	let seededSite: SiteInfo | undefined;
	let activeSitePath: string | undefined;
	if ( activeSite ) {
		const slug = siteSlug( activeSite.name );
		if ( ! slug ) throw new Error( 'The seeded active site name must have a non-empty slug' );
		activeSitePath = path.join( sitesRoot, slug );
		// Refuse to adopt an existing folder, including one of this case's bystanders.
		mkdirSync( activeSitePath );
		// WordPress is installed on first start; the site stays running, as a
		// site the user has open in Studio is.
		await runCreateSiteCommand(
			activeSitePath,
			{
				name: activeSite.name,
				wpVersion: 'latest',
				phpVersion: DEFAULT_PHP_VERSION,
				fileAccess: SITE_FILE_ACCESS_ALL_FILES,
				enableHttps: false,
				noStart: false,
				skipBrowser: true,
				skipLogDetails: true,
			},
			new Logger()
		);
		for ( const [ relativePath, content ] of Object.entries( activeSite.files ?? {} ) ) {
			const filePath = path.join( activeSitePath, relativePath );
			mkdirSync( path.dirname( filePath ), { recursive: true } );
			writeFileSync( filePath, content );
		}
		const site = await getSiteByFolder( activeSitePath );
		for ( const args of activeSite.wpCli ?? [] ) {
			await using command = await runWpCliCommand( site, args );
			const exitCode = await command.response.exitCode;
			const stdout = await command.response.stdoutText;
			const stderr = await command.response.stderrText;
			// WP-CLI `eval` exits 0 on PHP warnings, so seed scripts signal failure by printing SEED_ERROR.
			if ( exitCode !== 0 || stdout.includes( 'SEED_ERROR' ) ) {
				throw new Error(
					`Seed \`wp ${ args[ 0 ] }\` failed (exit ${ exitCode }): ${ stdout } ${ stderr }`
				);
			}
		}
		seededSite = {
			name: activeSite.name,
			path: activeSitePath,
			running: true,
		};
		const { id: localSiteId } = site;
		for ( const connection of activeSite.connectedWpcomSites ?? [] ) {
			await rememberRemoteSite( 'wpcom', localSiteId, { ...connection, localSiteId } );
		}
	}

	const remoteSite =
		remoteActiveSite &&
		( remoteActiveSite.remoteSite ?? formatRemoteSite( 'wpcom', remoteActiveSite.wpcomSiteId! ) );

	const inspect = async (): Promise< Inspection[] > => {
		if ( remoteSite && remoteActiveSite?.inspect?.length ) {
			return inspectLiveSite( remoteSite, remoteActiveSite.inspect );
		}
		if ( ! activeSitePath || ! activeSite?.inspect?.length ) {
			return [];
		}
		const site = await getSiteByFolder( activeSitePath );
		const inspections: Inspection[] = [];
		for ( const args of activeSite.inspect ) {
			try {
				await using command = await runWpCliCommand( site, args );
				inspections.push( {
					args,
					exitCode: await command.response.exitCode,
					stdout: await command.response.stdoutText,
					stderr: await command.response.stderrText,
				} );
			} catch ( error ) {
				inspections.push( {
					args,
					exitCode: null,
					stdout: '',
					stderr: error instanceof Error ? error.message : String( error ),
				} );
			}
		}
		return inspections;
	};

	return {
		inspect,
		activeSitePath,
		activeSite:
			remoteActiveSite && remoteSite
				? {
						name: remoteActiveSite.name,
						url: remoteActiveSite.url,
						path: '',
						running: false,
						remoteSite,
				  }
				: seededSite,
	};
}

// Runs WP-CLI on a live site through its provider, as the agent's live access does.
async function inspectLiveSite(
	remoteSite: string,
	commands: string[][]
): Promise< Inspection[] > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	const live = identifier
		? await openLiveSite( getProviderServices( provider ), identifier )
		: undefined;
	if ( ! live ) {
		throw new Error( `Studio can't open ${ remoteSite } to inspect it` );
	}
	try {
		const inspections: Inspection[] = [];
		for ( const args of commands ) {
			inspections.push( { args, ...( await live.wpCli( args ) ) } );
		}
		return inspections;
	} finally {
		await live.close();
	}
}

function readInput(): EvalRunnerInput {
	const prompt = process.argv[ 2 ];
	if ( ! prompt ) {
		throw new Error( 'Missing prompt argument' );
	}

	let vars: Record< string, unknown > = {};
	if ( process.argv[ 4 ] ) {
		try {
			vars = JSON.parse( process.argv[ 4 ] )?.vars ?? {};
		} catch {
			// ignore
		}
	}

	const envModel = process.env.STUDIO_EVAL_MODEL?.trim();
	const varModel = typeof vars.model === 'string' ? vars.model.trim() : undefined;
	const rawModel = varModel || envModel;
	const model = rawModel;

	let seed: EvalSeed | undefined;
	if ( vars.seed ) {
		seed = evalSeedSchema.parse( vars.seed );
	}

	const followUps = vars.followUps
		? z.array( z.object( { prompt: z.string() } ) ).parse( vars.followUps )
		: undefined;

	const answers = vars.answers ? evalAnswersSchema.parse( vars.answers ) : undefined;

	return {
		ui: vars.ui === true,
		prompt: ( vars.prompt as string ) ?? prompt,
		followUps,
		answers,
		timeoutMs: typeof vars.timeoutMs === 'number' ? vars.timeoutMs : undefined,
		stopAt: vars.stopAt ? z.array( stopRuleSchema ).parse( vars.stopAt ) : undefined,
		model,
		harness: typeof vars.harness === 'string' ? vars.harness : process.env.STUDIO_EVAL_HARNESS,
		seed,
	};
}

// The outcome's artifacts (each site's home page screenshot and HTML) go
// under STUDIO_EVAL_ARTIFACT_DIR, else the system's temp directory.
function artifactRoot(): string {
	const dir = process.env.STUDIO_EVAL_ARTIFACT_DIR?.trim() || os.tmpdir();
	mkdirSync( dir, { recursive: true } );
	return dir;
}

// The sites once they are at rest: a site that starts warms its other PHP
// workers in the background (warmRemainingWorkers() in php-server-child.ts),
// and each warm-up request loads WordPress, which can write to the site, so a
// fingerprint taken while that runs would count the warm-up as the turn's change.
// At rest is unchanged for three seconds, past a warm-up request's last write.
async function settledSites() {
	let before = await fingerprintSites();
	let quiet = 0;
	for ( let wait = 0; wait < 30 && quiet < 3; wait++ ) {
		await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
		const now = await fingerprintSites();
		quiet = sitesChanged( before, now ) ? 0 : quiet + 1;
		before = now;
	}
	return before;
}

async function runEval( input: EvalRunnerInput, sitesRoot: string ) {
	// Fail closed if the CLI or agent resolved its default root before the eval entry set it.
	if ( STUDIO_SITES_ROOT !== sitesRoot ) {
		throw new Error( 'Studio did not load the disposable eval sites root' );
	}
	const harness = selectHarness( input.harness );
	const startedAt = Date.now();
	const populateConfig = await prepareStudioConfig();
	const stopDaemon = await startEvalDaemon();
	let seeded: SeededFixtures | null = null;
	let inspections: Inspection[] = [];
	let outcome: TurnOutcome | { error: string } | null = null;
	let transcript: HarnessTranscript | undefined;
	try {
		populateConfig();
		await createBystanderSites( sitesRoot );
		if ( input.seed ) seeded = await seedFixtures( input.seed, sitesRoot );
		const sitesBeforeTurn = await settledSites();
		try {
			transcript = await harness.runConversation(
				{ ...input, prompt: input.prompt.trim() },
				{
					startedAt,
					activeSite: seeded?.activeSite,
					cwd: seeded?.activeSitePath ?? sitesRoot,
					sitesBeforeTurn,
					seededRemoteSites: Boolean(
						input.seed?.connectedWpcomSites?.length ||
							input.seed?.remoteSites?.length ||
							input.seed?.activeSite?.connectedWpcomSites?.length
					),
				}
			);
		} finally {
			outcome = await captureTurnOutcome(
				sitesBeforeTurn,
				seeded?.activeSitePath,
				mkdtempSync( path.join( artifactRoot(), 'studio-eval-outcome-' ) )
			).catch( ( caught ) => ( {
				error: caught instanceof Error ? caught.message : String( caught ),
			} ) );
			if ( seeded ) inspections = await seeded.inspect().catch( () => [] );
		}
		return {
			...transcript,
			harness: harness.id,
			timing: summarizeTiming( transcript.requests, transcript.toolEvents ),
			inspections,
			outcome,
		};
	} finally {
		await cleanupEvalSites( sitesRoot, input.seed?.localSite?.id ).catch( ( error ) => {
			console.warn( '[eval-runner] could not clean up eval sites:', error );
		} );
		await stopDaemon();
		if ( transcript ) transcript.phaseTimingsMs.total_eval_ms = Date.now() - startedAt;
	}
}

const RESULT_PREFIX = 'EVAL_RUNNER_RESULT_FILE=';

// Studio tools and the Agent SDK freely print to stdout (pi-tui spinners,
// daemon status, …). Keep that output separate from the result: redirect
// stdout writes to stderr during the run, serialize the result to a
// tmp file, and emit only `EVAL_RUNNER_RESULT_FILE=<path>` via a raw
// `fs.writeSync(1, …)` that bypasses the wrapper.
export async function main( sitesRoot: string ) {
	// The WP-CLI the SSH sites provider runs on the servers it reaches, as the CLI names it.
	process.env.STUDIO_WP_CLI_PHAR ??= getWpCliPharPath();
	const filePath = path.join( os.tmpdir(), `studio-eval-${ Date.now() }-${ process.pid }.json` );

	( process.stdout as unknown as { write: ( ...args: unknown[] ) => boolean } ).write = (
		...args: unknown[]
	) => {
		return ( process.stderr.write as unknown as ( ...args: unknown[] ) => boolean )( ...args );
	};
	const rawStdout = ( line: string ) => fsWriteSync( 1, line );
	const emit = ( payload: unknown ) => {
		try {
			writeFileSync( filePath, JSON.stringify( payload ) );
			rawStdout( `${ RESULT_PREFIX }${ filePath }` );
		} catch ( writeError ) {
			const msg = writeError instanceof Error ? writeError.message : String( writeError );
			process.stderr.write( `[eval-runner] failed to write ${ filePath }: ${ msg }\n` );
			rawStdout( JSON.stringify( { success: false, error: msg } ) );
		}
	};

	let exitCode = 0;
	try {
		emit( await runEval( readInput(), sitesRoot ) );
	} catch ( error ) {
		emit( { success: false, error: error instanceof Error ? error.message : String( error ) } );
		exitCode = 1;
	}
	// The Agent SDK keeps internal handles open past conversation end; bail out
	// rather than leaving promptfoo waiting on its exec child.
	process.exit( exitCode );
}
