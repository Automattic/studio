// The job matrix: tasks × models × harnesses × efforts × Studio versions ×
// attempts, as a list of trials with their ids.
import { agentFor } from './config.mjs';

// A Studio version as a trial names it: `local`, a tag (`v2.7.0`), a branch
// (`trunk`), `pr-6812`, or the first 8 characters of a commit.
export function studioLabel( studio ) {
	if ( ! studio ) return 'local';
	let name = studio.ref;
	if ( ! name || name === studio.sha ) name = studio.sha?.slice( 0, 8 );
	return String( name ?? 'unknown' )
		.replace( /^refs\/(heads|tags)\//, '' )
		.replace( /^#/, 'pr-' )
		.replace( /[^A-Za-z0-9.]+/g, '-' )
		.replace( /^-+|-+$/g, '' );
}

// What a trial is compared on, against the other trials of its task and model.
export function variantKey( { agent, mcp, effort, studio } ) {
	return `${ agent }${ mcp ? '+mcp' : '' }:${ effort }@${ studioLabel( studio ) }`;
}

export function trialIdFor( trial ) {
	return [
		trial.task.id,
		trial.model.key,
		trial.agent + ( trial.mcp ? '-mcp' : '' ),
		trial.effort,
		studioLabel( trial.studio ),
		trial.attempt,
	].join( '-' );
}

// `selection`: { tasks, models, harnesses, efforts, studios, attempts }. A
// harness names the agent for each model (see HARNESSES), so models and
// harnesses never multiply into pairs that can't run. Returns the trials, and
// the model/harness pairs left out (a maker with no CLI here).
export function buildMatrix( { tasks, models, harnesses, efforts, studios, attempts = 1 } ) {
	const trials = [];
	const skipped = [];
	const variantsOf = new Map();
	for ( const model of models ) {
		const variants = [];
		for ( const harness of harnesses ) {
			const run = agentFor( harness, model );
			if ( ! run ) {
				skipped.push( { harness, model: model.key } );
				continue;
			}
			for ( const effort of efforts ) {
				for ( const studio of studios ) variants.push( { ...run, effort, studio } );
			}
		}
		variantsOf.set( model, variants );
	}
	for ( const task of tasks ) {
		for ( const model of models ) {
			const fit = variantsOf.get( model );
			for ( let attempt = 1; attempt <= attempts; attempt++ ) {
				// Turn the order each attempt, so a slow hour does not always hit the same variant.
				const shift = ( attempt - 1 ) % Math.max( fit.length, 1 );
				for ( const variant of [ ...fit.slice( shift ), ...fit.slice( 0, shift ) ] ) {
					const trial = { task, model, ...variant, attempt };
					trials.push( { ...trial, id: trialIdFor( trial ) } );
				}
			}
		}
	}
	return { trials, skipped };
}

// A job id from a date, safe as a folder name.
export function jobId( date = new Date() ) {
	return date.toISOString().replace( /[:.]/g, '-' );
}

// What a sandbox needs to run one trial, as JSON (instruction and model prices
// included), so it runs exactly what was planned on the launching computer.
export function serializeTrial( trial ) {
	const { task, model } = trial;
	return {
		id: trial.id,
		task: {
			id: task.id,
			title: task.title,
			site: task.site,
			text: task.text,
			hash: task.hash,
			timeoutMs: task.timeoutMs ?? null,
		},
		model: {
			key: model.key,
			id: model.id,
			label: model.label,
			provider: model.provider,
			prices: model.prices,
		},
		agent: trial.agent,
		mcp: Boolean( trial.mcp ),
		effort: trial.effort,
		studio: trial.studio,
		attempt: trial.attempt,
	};
}
