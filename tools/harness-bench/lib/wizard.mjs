// The interactive side of studio-bench: the menu, the job picker and adding
// a task. Every choice here has a flag on `studio-bench run`, for CI.
import path from 'node:path';
import { confirm, editor, input, search, select } from '@inquirer/prompts';
import {
	AGENTS,
	DEFAULT_EFFORT,
	HARNESSES,
	nativeAgent,
	EFFORTS,
	JOBS_DIR,
	loadTasks,
	REPO_ROOT,
	slugify,
	TASK_ID,
	TASKS_DIR,
	writeTask,
} from './config.mjs';
import { historyIndex } from './estimate.mjs';
import { jobHistory, listJobs, readJob } from './jobs.mjs';
import { matrixPicker } from './picker.mjs';
import { AXES } from './report.mjs';
import { catalogModels } from './models.mjs';
import { planJob, printPlan, summarizePick } from './selection.mjs';
import { listReleases, resolveStudio } from './studio-builds.mjs';

const AXIS_HINTS = {
	harness: "WordPress Studio vs the model's own CLI (with or without the MCP), per model",
	model: 'several models, each on the same harness',
	effort: 'effort levels on one harness and model',
	studio: 'two or more Studio versions, all else the same',
};

// The picker's sections, from the config, the task library and the versions
// already offered.
export function pickerSections( { tasks, studioOptions, models } ) {
	return [
		{
			id: 'compare',
			title: 'What does this job compare?',
			note: 'one variable changes, the rest stays the same',
			single: true,
			options: Object.entries( AXES ).map( ( [ value, axis ] ) => ( {
				value,
				label: axis.label,
				hint: AXIS_HINTS[ value ],
				checked: value === 'harness',
			} ) ),
		},
		{
			id: 'tasks',
			title: 'Tasks',
			options: [
				...tasks.map( ( task ) => ( {
					value: task.id,
					label: task.title,
					hint: `${ task.id }${ task.source === 'user' ? ', yours' : '' }`,
					checked: task.id === 'cafe',
				} ) ),
				{ value: '+task', label: 'New task…', action: 'add-task' },
			],
		},
		{
			id: 'models',
			title: 'Models',
			note: 'each one brings its own CLI',
			options: [
				...models.map( ( model ) => {
					const cli = nativeAgent( model );
					return {
						value: model.key,
						label: model.label,
						hint: `${ model.id }, ${ cli ? AGENTS[ cli ].label : 'no CLI: Studio only' }`,
						checked: model.key === 'opus',
					};
				} ),
				{ value: '+model', label: 'More models…', action: 'add-model' },
			],
		},
		{
			id: 'harnesses',
			title: 'Harnesses',
			note: 'how each picked model runs',
			options: Object.entries( HARNESSES ).map( ( [ value, harness ] ) => ( {
				value,
				label: harness.label,
				hint: harness.hint,
				checked: value === 'studio' || value === 'cli',
			} ) ),
		},
		{
			id: 'efforts',
			title: 'Effort',
			options: EFFORTS.map( ( effort ) => ( {
				value: effort,
				label: effort,
				checked: effort === DEFAULT_EFFORT,
			} ) ),
		},
		{
			id: 'studios',
			title: 'Studio versions',
			note: 'Modal builds each one once',
			options: [
				...studioOptions,
				{
					value: '+studio',
					label: 'Another version (branch, tag, #PR, commit)…',
					action: 'add-studio',
				},
			],
		},
	];
}

export function selectionOf( picked, attempts, { tasks, models } ) {
	return {
		tasks: tasks.filter( ( t ) => picked.tasks?.includes( t.id ) ),
		models: models.filter( ( m ) => picked.models?.includes( m.key ) ),
		harnesses: picked.harnesses ?? [],
		efforts: picked.efforts ?? [],
		studioRefs: picked.studios ?? [],
		attempts,
	};
}

function studioOptionsFor() {
	const options = [ { value: 'trunk', label: 'trunk', hint: 'the latest commit', checked: true } ];
	let releases = [];
	try {
		releases = listReleases( { limit: 3 } );
	} catch {
		// Best effort: go on without it.
	}
	for ( const tag of releases ) options.push( { value: tag, label: tag, hint: 'release' } );
	try {
		const local = resolveStudio( 'local', { remote: 'origin' } );
		options.push( {
			value: 'local',
			label: `This checkout (${ local.sha.slice( 0, 8 ) })`,
			hint: local.pushed ? 'its commit, as pushed' : 'not on GitHub yet: push it to use it',
		} );
	} catch {
		// Best effort: go on without it.
	}
	return options;
}

export async function runWizard( { config, launch } ) {
	let tasks = loadTasks();
	const index = historyIndex( jobHistory( config.models ) );
	const studioOptions = studioOptionsFor();
	const catalog = catalogModels( config );
	// The presets, then any model added from the catalog in this session.
	const models = catalog.filter( ( m ) => m.preset );
	let state = { picked: undefined, attempts: 1, cursor: 0 };
	let answer;
	for (;;) {
		const sections = pickerSections( { tasks, studioOptions, models } );
		answer = await matrixPicker( {
			message: 'Plan a job',
			sections,
			...state,
			summarize: ( picked, attempts ) =>
				summarizePick( selectionOf( picked, attempts, { tasks, models } ), {
					index,
					config,
					compare: picked.compare?.[ 0 ],
				} ),
		} );
		state = { picked: answer.picked, attempts: answer.attempts, cursor: answer.cursor };
		if ( answer.action === 'add-task' ) {
			const dir = await addTask( {} );
			tasks = loadTasks();
			const id = path.basename( dir );
			state.picked = { ...state.picked, tasks: [ ...( state.picked.tasks ?? [] ), id ] };
			continue;
		}
		if ( answer.action === 'add-model' ) {
			const key = await search( {
				message: 'Find a model (type to filter):',
				source: ( term ) =>
					catalog
						.filter( ( m ) => ! models.includes( m ) )
						.filter( ( m ) =>
							! term ? true : `${ m.id } ${ m.label }`.toLowerCase().includes( term.toLowerCase() )
						)
						.map( ( m ) => ( {
							value: m.key,
							name: `${ m.label }  (${ m.id })`,
							description: `$${ m.prices.input } in / $${
								m.prices.output
							} out per million tokens, ${
								nativeAgent( m ) ? AGENTS[ nativeAgent( m ) ].label : 'Studio only'
							}`,
						} ) ),
			} );
			models.push( catalog.find( ( m ) => m.key === key ) );
			state.picked = { ...state.picked, models: [ ...( state.picked.models ?? [] ), key ] };
			continue;
		}
		if ( answer.action === 'add-studio' ) {
			const ref = await input( { message: 'Studio version (branch, tag, #PR or commit):' } );
			if ( ref.trim() ) {
				try {
					const studio = resolveStudio( ref.trim() );
					studioOptions.push( {
						value: ref.trim(),
						label: ref.trim(),
						hint: studio.sha.slice( 0, 8 ),
					} );
					state.picked = {
						...state.picked,
						studios: [ ...( state.picked.studios ?? [] ), ref.trim() ],
					};
				} catch ( error ) {
					console.log( error.message );
				}
			}
			continue;
		}
		break;
	}
	const compare = answer.picked.compare?.[ 0 ];
	const selection = selectionOf( answer.picked, answer.attempts, { tasks, models } );
	console.log( 'Finding the Studio versions on GitHub…' );
	const plan = planJob( selection );
	const { estimateJob } = await import( './estimate.mjs' );
	const estimate = estimateJob( plan.trials, { index, config } );
	printPlan( plan, estimate, compare, selection );
	const go = await confirm( {
		message: `Start ${ plan.trials.length } trials on Modal, for about $${ estimate.usd.toFixed(
			2
		) }?`,
		default: false,
	} );
	if ( ! go ) return null;
	const watch = await confirm( {
		message: 'Wait here and fetch the results when the job ends?',
		default: true,
	} );
	return launch( { trials: plan.trials, compare, watch } );
}

// Adds a task. Asks for whatever `fields` lacks.
export async function addTask( fields ) {
	const text =
		fields.text ??
		( await editor( {
			message: 'The instruction the agent gets (your editor opens; save and close it):',
			validate: ( v ) => ( v.trim() ? true : 'Write the instruction.' ),
		} ) );
	const title =
		fields.title ??
		( await input( { message: 'A short title:', validate: ( v ) => Boolean( v.trim() ) } ) );
	const existing = new Set( loadTasks().map( ( t ) => t.id ) );
	const id =
		fields.id ??
		( await input( {
			message: 'Id (lowercase, dashes):',
			default: slugify( title ),
			validate: ( v ) =>
				! TASK_ID.test( v )
					? 'Lowercase letters, digits and dashes.'
					: existing.has( v )
					? 'That id is taken.'
					: true,
		} ) );
	const site =
		fields.site ??
		( ( await input( { message: 'Site name in the instruction (optional):' } ) ) || null );
	const tags =
		fields.tags ??
		( await input( { message: 'Tags, comma-separated (optional):' } ) )
			.split( ',' )
			.map( ( t ) => t.trim() )
			.filter( Boolean );
	const shared =
		fields.shared ??
		( await select( {
			message: 'Keep it where?',
			choices: [
				{
					value: true,
					name: `In the repo (${ path.relative(
						REPO_ROOT,
						TASKS_DIR
					) }/), to share in a pull request`,
				},
				{ value: false, name: 'Only on this computer (~/.studio-bench/tasks)' },
			],
		} ) );
	return writeTask( { id, title, site, tags, text }, shared ? TASKS_DIR : undefined );
}

export async function mainMenu( { config, launch, watchJob, finishLocal } ) {
	const choice = await select( {
		message: 'studio-bench',
		choices: [
			{ value: 'run', name: 'Plan and start a job on Modal' },
			{ value: 'results', name: "See a job's results" },
			{ value: 'fetch', name: 'Fetch or watch a job from Modal' },
			{ value: 'task', name: 'Add a task' },
		],
	} );
	if ( choice === 'run' ) return runWizard( { config, launch } );
	if ( choice === 'task' ) return console.log( `Added ${ await addTask( {} ) }` );
	const local = listJobs();
	if ( choice === 'results' ) {
		if ( ! local.length ) return console.log( 'No jobs here yet: fetch one first.' );
		const job = await select( {
			message: 'Which job?',
			choices: local.map( ( id ) => {
				const { status, trials } = readJob( path.join( JOBS_DIR, id ), config.models );
				return { value: id, name: `${ id }  ${ status?.state ?? '?' }  ${ trials.length } trials` };
			} ),
		} );
		return finishLocal( job );
	}
	const job = await input( { message: 'Job id:', default: local[ 0 ] } );
	return watchJob( job.trim() );
}
