#!/usr/bin/env node
// studio-bench: benchmarks WordPress Studio's agent against other coding
// agents, on Modal. Run it with no command for the interactive menu.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
	AGENTS,
	CONFIG_FILE,
	EFFORTS,
	JOBS_DIR,
	loadConfig,
	loadTasks,
	nativeAgent,
	ROOT,
} from './lib/config.mjs';
import { estimateJob, historyIndex } from './lib/estimate.mjs';
import { importLegacy, jobHistory, listJobs, readJob, writeJobSummary } from './lib/jobs.mjs';
import { jobId } from './lib/plan.mjs';
import { AXES, buildMarkdown } from './lib/report.mjs';
import {
	describeComparison,
	parseSelection,
	planJob,
	planMatrix,
	printPlan,
	resolveStudios,
} from './lib/selection.mjs';
import { writeView } from './lib/view.mjs';

const HELP = `studio-bench: benchmark WordPress Studio's agent against other coding agents, on Modal.

  studio-bench                       the interactive menu (pick a job, see results, add a task)
  studio-bench run [options]         plan a job and start it on Modal
      -t, --task <ids>               tasks (see \`tasks list\`), comma-separated
      -m, --model <names>            ${ Object.keys( loadConfig().models ).join(
				', '
			) }, or any id from \`models --all\`
      -H, --harness <names>          studio, cli (the model's own CLI), cli+mcp (default: studio,cli)
      -e, --effort <levels>          ${ EFFORTS.join( ', ' ) } (default: medium)
      -s, --studio <refs>            Studio versions: trunk, v2.7.0, #6812, a commit, local (default: trunk)
      -k, --attempts <n>             attempts of each trial (default: 1)
      -c, --compare <axis>           the one variable the job compares: ${ Object.keys( AXES ).join(
				', '
			) }
          --max-parallel <n>         sandboxes at once (default: bench.config.json)
          --dry-run                  print the matrix and the estimate, start nothing
          --json                     with --dry-run: the plan as JSON, for agents
      -y, --yes                      start without asking (after showing the matrix)
          --watch                    wait for the job here and fetch it when it ends
  studio-bench results [--pick]            the latest job: fetches what's new on Modal, prints the
                                           summary and opens the side-by-side viewer
  studio-bench report [job...] [--compare <axis>] [--baseline <value>]   the tables, as Markdown
  studio-bench view [job...] [--compare <axis>]  the viewer for several jobs together
  studio-bench jobs [list] [--remote]      jobs here, or on Modal
  studio-bench jobs fetch [<job> --sites]  fetch what's new (with a job and --sites: its sites too)
  studio-bench jobs watch [job]            wait for a job to end, then show it
  studio-bench jobs import <results.jsonl> bring in results of the old harness-bench
  studio-bench models [--all]              the preset models, or every model you can pass to -m
  studio-bench tasks [list]                the task library
  studio-bench tasks add                   add a task (asks, or --id --title --site --tags --file --shared)
  studio-bench image --studio <ref>        build the Modal image of a Studio version ahead of a job
  studio-bench doctor                      check Modal sign-in, workspace and secret
  studio-bench schema                      write schema/trial-result.schema.json

From the repo root, run any of these as: npm run bench -- <command>
Jobs are kept in ${ JOBS_DIR } (STUDIO_BENCH_HOME moves it).`;

const config = loadConfig();
const log = ( ...args ) => console.log( ...args );

function fail( message ) {
	console.error( `\n${ message }` );
	process.exit( 1 );
}

// --- plan and launch ---------------------------------------------------------

async function launch( { trials, compare, maxParallel, watch } ) {
	const { connectModal } = await import( './modal/auth.mjs' );
	const { launchJob } = await import( './modal/launch.mjs' );
	const { client, workspace, source, profile } = await connectModal( config );
	const job = jobId();
	try {
		log(
			`Modal: ${ source === 'env' ? 'token from MODAL_TOKEN_ID' : `profile ${ profile }` }${
				workspace ? `, workspace ${ workspace }` : ''
			}.`
		);
		await launchJob( {
			client,
			config: { ...config, compare },
			job,
			trials,
			maxParallel: maxParallel ?? config.modal.maxParallel,
			launchedBy: { source, workspace, ci: Boolean( process.env.CI ) },
			log,
		} );
	} finally {
		client.close();
	}
	log( `\nJob ${ job } started. This computer is free now.` );
	log( '  studio-bench results   shows the latest job, fetching it from Modal first' );
	if ( watch ) await watchJob( job );
	return job;
}

// --- jobs -----------------------------------------------------------------

async function fetchOnce( job, { sites = false } = {} ) {
	const { connectModal } = await import( './modal/auth.mjs' );
	const { fetchJob } = await import( './modal/fetch.mjs' );
	const { client } = await connectModal( config );
	try {
		return await fetchJob( { client, config, job, sites, log } );
	} finally {
		client.close();
	}
}

// Brings down whatever is new on Modal before showing results. Without a
// Modal sign-in it says so and shows what is here.
async function sync() {
	try {
		const { connectModal } = await import( './modal/auth.mjs' );
		const { syncJobs } = await import( './modal/fetch.mjs' );
		const { client } = await connectModal( config );
		try {
			const { fetched } = await syncJobs( { client, config, log } );
			for ( const job of fetched )
				writeJobSummary( path.join( JOBS_DIR, job ), { models: config.models } );
		} finally {
			client.close();
		}
	} catch ( error ) {
		log( `Couldn't check Modal for new results (${ error.message }). Showing what's here.` );
	}
}

// Opens a file in the default app (the viewer in the browser).
function openFile( file ) {
	const opener = { darwin: 'open', win32: 'explorer' }[ process.platform ] ?? 'xdg-open';
	try {
		spawn( opener, [ file ], { detached: true, stdio: 'ignore' } ).unref();
	} catch {
		// No opener: the path is printed anyway.
	}
}

function finishLocal( job ) {
	const dir = path.join( JOBS_DIR, job );
	const plan = readJson( path.join( dir, 'config.json' ) );
	const compare = plan?.settings?.compare;
	writeJobSummary( dir, { models: config.models } );
	const file = writeView( [ readJob( dir, config.models ) ], {
		viewDir: path.join( dir, 'view' ),
		title: `Job ${ job }`,
		tasks: Object.fromEntries( loadTasks().map( ( t ) => [ t.id, t ] ) ),
		models: config.models,
		axes: compare ? [ compare ] : undefined,
	} );
	log( `Summary: ${ path.join( dir, 'summary.md' ) }\nViewer:  ${ file }` );
}

async function watchJob( job, { everyMs = 120_000 } = {} ) {
	for (;;) {
		const status = await fetchOnce( job );
		if ( status.state !== 'running' ) {
			showResults( job );
			return status;
		}
		await new Promise( ( resolve ) => setTimeout( resolve, everyMs ) );
	}
}

const readJson = ( file ) => {
	try {
		return JSON.parse( readFileSync( file, 'utf8' ) );
	} catch {
		return null;
	}
};

// --- commands ---------------------------------------------------------------

async function cmdRun( argv ) {
	const { values: o } = parseArgs( {
		args: argv,
		options: {
			task: { type: 'string', short: 't' },
			model: { type: 'string', short: 'm' },
			harness: { type: 'string', short: 'H' },
			effort: { type: 'string', short: 'e' },
			studio: { type: 'string', short: 's' },
			attempts: { type: 'string', short: 'k', default: '1' },
			compare: { type: 'string', short: 'c' },
			'max-parallel': { type: 'string' },
			'dry-run': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
			yes: { type: 'boolean', short: 'y', default: false },
			watch: { type: 'boolean', default: false },
		},
	} );
	if ( ! o.task || ! o.model ) {
		if ( process.stdin.isTTY )
			return ( await import( './lib/wizard.mjs' ) ).runWizard( { config, launch } );
		fail( 'run needs --task and --model (or a terminal, for the picker). See --help.' );
	}
	if ( o.compare && ! AXES[ o.compare ] )
		fail( `--compare takes ${ Object.keys( AXES ).join( ', ' ) }.` );
	const tasks = loadTasks();
	const selection = parseSelection(
		{
			tasks: o.task,
			models: o.model,
			harnesses: o.harness,
			efforts: o.effort,
			studios: o.studio,
			attempts: o.attempts,
		},
		{ config, tasks }
	);
	const comparison = describeComparison( selection, o.compare );
	if ( comparison.problem ) fail( comparison.problem );
	const plan = planJob( selection );
	if ( ! plan.trials.length ) fail( 'These choices make no trials.' );
	const estimate = estimateJob( plan.trials, {
		index: historyIndex( jobHistory( config.models ) ),
		config,
	} );
	if ( o.json ) {
		if ( ! o[ 'dry-run' ] ) fail( '--json goes with --dry-run.' );
		log(
			JSON.stringify(
				{
					compare: o.compare ?? null,
					studios: plan.studios,
					matrix: planMatrix( plan.trials ),
					trials: plan.trials.map( ( t ) => t.id ),
					skipped: plan.skipped,
					estimate,
				},
				null,
				'\t'
			)
		);
		return;
	}
	printPlan( plan, estimate, o.compare, selection, log );
	if ( o[ 'dry-run' ] ) {
		log( '\nDry run: nothing started.' );
		return;
	}
	if ( ! o.yes ) {
		if ( ! process.stdin.isTTY ) fail( 'Add --yes to start without a terminal (CI).' );
		const { confirm } = await import( '@inquirer/prompts' );
		if (
			! ( await confirm( {
				message: `Start ${ plan.trials.length } trials on Modal?`,
				default: false,
			} ) )
		)
			return;
	}
	await launch( {
		trials: plan.trials,
		compare: o.compare,
		maxParallel: o[ 'max-parallel' ] ? Number( o[ 'max-parallel' ] ) : undefined,
		watch: o.watch,
	} );
}

// Runs one trial in this machine: what each Modal sandbox does.
async function cmdTrial( argv ) {
	const { values: o } = parseArgs( {
		args: argv,
		options: {
			trial: { type: 'string' },
			job: { type: 'string' },
			'jobs-dir': { type: 'string', default: JOBS_DIR },
			'studio-path': { type: 'string' },
			host: { type: 'string', default: 'modal' },
			'no-measure': { type: 'boolean', default: false },
			'no-capture': { type: 'boolean', default: false },
		},
	} );
	if ( ! o.trial || ! o.job || ! o[ 'studio-path' ] )
		fail( 'trial needs --trial <file.json>, --job and --studio-path.' );
	const { runTrial } = await import( './lib/runner.mjs' );
	const trial = JSON.parse( readFileSync( o.trial, 'utf8' ) );
	const settings =
		readJson( path.join( o[ 'jobs-dir' ], o.job, 'config.json' ) )?.settings ?? config;
	const record = await runTrial( trial, {
		job: o.job,
		jobDir: path.join( o[ 'jobs-dir' ], o.job ),
		studioPath: o[ 'studio-path' ],
		config: settings,
		host: { kind: o.host, cpu: settings.modal?.cpu, memoryMiB: settings.modal?.memoryMiB },
		measure: ! o[ 'no-measure' ],
		capture: ! o[ 'no-capture' ],
		verbose: Boolean( process.env.BENCH_VERBOSE ),
	} );
	process.exitCode = record.success ? 0 : 2;
}

async function cmdJobs( argv ) {
	const [ sub = 'list', ...rest ] = argv;
	const { values: o, positionals } = parseArgs( {
		args: rest,
		allowPositionals: true,
		options: {
			remote: { type: 'boolean', default: false },
			sites: { type: 'boolean', default: false },
		},
	} );
	if ( sub === 'list' ) {
		if ( o.remote ) {
			const { connectModal } = await import( './modal/auth.mjs' );
			const { listRemoteJobs } = await import( './modal/fetch.mjs' );
			const { client } = await connectModal( config );
			try {
				for ( const { job, status } of await listRemoteJobs( { client, config } ) ) {
					log(
						`${ job }  ${ status?.state ?? '?' }  ${ status?.done ?? '?' }/${
							status?.total ?? '?'
						}`
					);
				}
			} finally {
				client.close();
			}
			return;
		}
		for ( const job of listJobs() ) {
			const { status, trials } = readJob( path.join( JOBS_DIR, job ), config.models );
			const ok = trials.filter( ( t ) => t.success ).length;
			log( `${ job }  ${ status?.state ?? '?' }  ${ ok }/${ trials.length } ok` );
		}
		return;
	}
	const job = positionals[ 0 ];
	if ( sub === 'fetch' && ! job && ! o.sites ) {
		await sync();
		return;
	}
	if ( sub === 'fetch' ) {
		if ( ! job ) fail( 'jobs fetch <job> --sites' );
		const status = await fetchOnce( job, { sites: o.sites } );
		finishLocal( job );
		return status;
	}
	if ( sub === 'watch' ) {
		return watchJob( job ?? listJobs()[ 0 ] ?? fail( 'No jobs yet.' ) );
	}
	if ( sub === 'import' ) {
		if ( ! job || ! existsSync( job ) )
			fail( 'jobs import <path to the old results/results.jsonl>' );
		const out = importLegacy( path.resolve( job ), { models: config.models } );
		log(
			`Imported ${ out.trials } trials into ${ out.jobs.length } jobs: ${ out.jobs.join( ', ' ) }`
		);
		return;
	}
	fail( `Unknown: jobs ${ sub }. See --help.` );
}

function jobsFrom( positionals ) {
	const ids = positionals.length ? positionals : listJobs().slice( 0, 1 );
	if ( ! ids.length ) fail( 'No jobs here yet. Fetch one with `studio-bench jobs fetch <job>`.' );
	return ids.map( ( id ) => {
		const dir = path.isAbsolute( id ) ? id : path.join( JOBS_DIR, id );
		if ( ! existsSync( dir ) ) fail( `No job at ${ dir }.` );
		return readJob( dir, config.models );
	} );
}

async function cmdReport( argv ) {
	const { values: o, positionals } = parseArgs( {
		args: argv,
		allowPositionals: true,
		options: {
			compare: { type: 'string', short: 'c' },
			baseline: { type: 'string' },
			offline: { type: 'boolean', default: false },
		},
	} );
	if ( ! o.offline ) await sync();
	const jobs = jobsFrom( positionals );
	const md = buildMarkdown(
		jobs.flatMap( ( j ) => j.trials ),
		{
			title: jobs.map( ( j ) => j.id ).join( ' + ' ),
			axes: o.compare ? [ o.compare ] : undefined,
			baseline: o.baseline,
		}
	);
	log( md );
}

async function cmdView( argv ) {
	const { values: o, positionals } = parseArgs( {
		args: argv,
		allowPositionals: true,
		options: {
			compare: { type: 'string', short: 'c' },
			out: { type: 'string' },
			offline: { type: 'boolean', default: false },
			'no-open': { type: 'boolean', default: false },
		},
	} );
	if ( ! o.offline ) await sync();
	const jobs = jobsFrom( positionals );
	const viewDir =
		o.out ??
		( jobs.length === 1
			? path.join( jobs[ 0 ].dir, 'view' )
			: path.join( JOBS_DIR, '..', 'views', jobs.map( ( j ) => j.id ).join( '+' ) ) );
	const file = writeView( jobs, {
		viewDir,
		title: jobs.map( ( j ) => `Job ${ j.id }` ).join( ' + ' ),
		tasks: Object.fromEntries( loadTasks().map( ( t ) => [ t.id, t ] ) ),
		models: config.models,
		axes: o.compare ? [ o.compare ] : undefined,
	} );
	log( file );
	if ( ! o[ 'no-open' ] ) openFile( file );
}

// The latest job's results, fetched from Modal first: the summary here, and
// the side-by-side viewer in the browser. `--pick` chooses another job.
async function cmdResults( argv ) {
	const { values: o } = parseArgs( {
		args: argv,
		options: {
			pick: { type: 'boolean', default: false },
			offline: { type: 'boolean', default: false },
			'no-open': { type: 'boolean', default: false },
		},
	} );
	if ( ! o.offline ) await sync();
	const jobs = listJobs();
	if ( ! jobs.length ) fail( 'No jobs yet. Start one with `studio-bench run`.' );
	let job = jobs[ 0 ];
	if ( o.pick && process.stdin.isTTY ) job = await pickJob( jobs );
	showResults( job, { open: ! o[ 'no-open' ] } );
}

async function pickJob( jobs ) {
	const { select } = await import( '@inquirer/prompts' );
	return select( {
		message: 'Which job?',
		choices: jobs.map( ( id ) => {
			const { status, trials } = readJob( path.join( JOBS_DIR, id ), config.models );
			const ok = trials.filter( ( t ) => t.success ).length;
			const what = [ ...new Set( trials.map( ( t ) => t.task.id ) ) ].join( ', ' );
			return {
				value: id,
				name: `${ id.slice( 0, 16 ).replace( 'T', ' ' ) }  ${ what }  ${ ok }/${
					trials.length
				} ok${ status?.state === 'running' ? '  (still running)' : '' }`,
			};
		} ),
	} );
}

function showResults( job, { open = true } = {} ) {
	finishLocal( job );
	const dir = path.join( JOBS_DIR, job );
	const summary = readJson( path.join( dir, 'result.json' ) );
	const status = readJson( path.join( dir, 'status.json' ) );
	log(
		`\nJob ${ job }: ${ summary?.succeeded ?? 0 } of ${ summary?.trials ?? 0 } trials OK, $${
			summary?.costUsd ?? 0
		} in model cost${ status?.state === 'running' ? ', still running' : '' }.`
	);
	if ( open ) openFile( path.join( dir, 'view', 'index.html' ) );
}

async function cmdTasks( argv ) {
	const [ sub = 'list', ...rest ] = argv;
	if ( sub === 'list' ) {
		for ( const task of loadTasks() ) {
			log(
				`${ task.id.padEnd( 24 ) } ${ task.title }${ task.source === 'user' ? '  (yours)' : '' }${
					task.tags.length ? `  [${ task.tags.join( ', ' ) }]` : ''
				}`
			);
		}
		return;
	}
	if ( sub === 'show' ) {
		const task = loadTasks().find( ( t ) => t.id === rest[ 0 ] );
		if ( ! task ) fail( `No task "${ rest[ 0 ] }".` );
		log( `${ task.title } (${ task.id }, ${ task.dir })\n\n${ task.text }` );
		return;
	}
	if ( sub === 'add' ) {
		const { values: o } = parseArgs( {
			args: rest,
			options: {
				id: { type: 'string' },
				title: { type: 'string' },
				site: { type: 'string' },
				tags: { type: 'string' },
				file: { type: 'string' },
				shared: { type: 'boolean', default: false },
			},
		} );
		const { addTask } = await import( './lib/wizard.mjs' );
		const dir = await addTask( {
			id: o.id,
			title: o.title,
			site: o.site,
			tags: o.tags?.split( ',' ).map( ( t ) => t.trim() ),
			text: o.file ? readFileSync( o.file, 'utf8' ) : undefined,
			shared: o.shared,
		} );
		log( `Added ${ dir }` );
		return;
	}
	fail( `Unknown: tasks ${ sub }. See --help.` );
}

async function cmdImage( argv ) {
	const { values: o } = parseArgs( {
		args: argv,
		options: { studio: { type: 'string', short: 's', default: 'trunk' } },
	} );
	const [ studio ] = resolveStudios( [ o.studio ] );
	const { connectModal } = await import( './modal/auth.mjs' );
	const { ensureImages } = await import( './modal/image.mjs' );
	const { client } = await connectModal( config );
	try {
		const names = await ensureImages( client, config, [ studio.sha ], { log } );
		log( `Image for Studio ${ o.studio }: ${ names[ studio.sha ] }` );
	} finally {
		client.close();
	}
}

async function cmdModels( argv ) {
	const { values: o } = parseArgs( {
		args: argv,
		options: { all: { type: 'boolean', default: false } },
	} );
	const { catalogModels } = await import( './lib/models.mjs' );
	const models = catalogModels( config ).filter( ( m ) => o.all || m.preset );
	for ( const m of models ) {
		const cli = nativeAgent( m );
		const runs = cli ? AGENTS[ cli ].label : 'Studio only';
		log(
			`${ m.key.padEnd( 24 ) } ${ m.label.padEnd( 24 ) } ${ runs.padEnd( 16 ) } $${
				m.prices.input
			} in / $${ m.prices.output } out per 1M`
		);
	}
	if ( ! o.all )
		log( '\nThe presets from bench.config.json. `models --all` lists every model -m takes.' );
}

async function cmdDoctor() {
	const { connectModal } = await import( './modal/auth.mjs' );
	log( `Config: ${ CONFIG_FILE }\nJobs:   ${ JOBS_DIR }\nTasks:  ${ loadTasks().length }` );
	try {
		const { client, workspace, source, profile } = await connectModal( config );
		log(
			`Modal:  signed in with ${
				source === 'env' ? 'MODAL_TOKEN_ID' : `profile ${ profile }`
			}, workspace ${ workspace ?? 'unknown' }.`
		);
		if ( ! config.modal.workspace )
			log(
				'        Set modal.workspace in bench.config.json so everyone runs in the team workspace.'
			);
		try {
			await client.secrets.fromName( config.modal.secretName );
			log( `Secret: ${ config.modal.secretName } found.` );
		} catch {
			log(
				`Secret: ${ config.modal.secretName } is missing in this workspace. It holds ANTHROPIC_API_KEY, OPENAI_API_KEY and GEMINI_API_KEY.`
			);
		}
		client.close();
	} catch ( error ) {
		log( `Modal:  ${ error.message }` );
		process.exitCode = 1;
	}
}

async function cmdSchema() {
	const { z } = await import( 'zod' );
	const { trialResult } = await import( './lib/schema.mjs' );
	const file = path.join( ROOT, 'schema', 'trial-result.schema.json' );
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync(
		file,
		`${ JSON.stringify( z.toJSONSchema( trialResult, { io: 'input' } ), null, '\t' ) }\n`
	);
	log( file );
}

const COMMANDS = {
	run: cmdRun,
	trial: cmdTrial,
	jobs: cmdJobs,
	report: cmdReport,
	view: cmdView,
	tasks: cmdTasks,
	image: cmdImage,
	doctor: cmdDoctor,
	models: cmdModels,
	results: cmdResults,
	schema: cmdSchema,
};

async function main( argv ) {
	const [ command, ...rest ] = argv;
	if ( command === '--help' || command === '-h' || command === 'help' ) return log( HELP );
	if ( ! command ) {
		if ( ! process.stdin.isTTY ) return log( HELP );
		const { mainMenu } = await import( './lib/wizard.mjs' );
		return mainMenu( { config, launch, results: cmdResults } );
	}
	if ( ! COMMANDS[ command ] ) fail( `Unknown command "${ command }".\n\n${ HELP }` );
	try {
		await COMMANDS[ command ]( rest );
	} catch ( error ) {
		if ( error?.name === 'ExitPromptError' ) return;
		fail( error instanceof Error ? error.message : String( error ) );
	}
}

await main( process.argv.slice( 2 ) );
