// From what was picked (in the picker or with flags) to the job's trials.
import { AGENTS, canRun, EFFORTS } from './config.mjs';
import { estimateJob, formatEstimate } from './estimate.mjs';
import { buildMatrix } from './plan.mjs';
import { resolveStudio } from './studio-builds.mjs';

export const MCP_CHOICES = {
	off: [ false ],
	on: [ true ],
	both: [ false, true ],
};

const list = ( csv ) =>
	String( csv ?? '' )
		.split( ',' )
		.map( ( s ) => s.trim() )
		.filter( Boolean );

// Checks names against the config and task library; returns the pieces.
export function parseSelection(
	{ tasks: taskIds, models: modelKeys, agents, efforts, mcp = 'off', studios, attempts = 1 },
	{ config, tasks }
) {
	const unknown = ( kind, names, known ) => {
		const bad = names.filter( ( n ) => ! known.includes( n ) );
		if ( bad.length )
			throw new Error(
				`Unknown ${ kind }: ${ bad.join( ', ' ) }. Known: ${ known.join( ', ' ) }.`
			);
	};
	const taskList = list( taskIds );
	unknown(
		'task',
		taskList,
		tasks.map( ( t ) => t.id )
	);
	const modelList = list( modelKeys );
	unknown( 'model', modelList, Object.keys( config.models ) );
	const agentList = list( agents );
	unknown( 'agent', agentList, Object.keys( AGENTS ) );
	const effortList = list( efforts || config.effort || 'medium' );
	unknown( 'effort', effortList, EFFORTS );
	if ( ! MCP_CHOICES[ mcp ] ) throw new Error( `--mcp takes off, on or both, not "${ mcp }".` );
	const n = Number( attempts );
	if ( ! Number.isInteger( n ) || n < 1 )
		throw new Error( `Attempts must be a whole number from 1, not "${ attempts }".` );
	return {
		tasks: tasks.filter( ( t ) => taskList.includes( t.id ) ),
		models: modelList.map( ( key ) => config.models[ key ] ),
		agents: agentList,
		efforts: effortList,
		mcp: MCP_CHOICES[ mcp ],
		studioRefs: list( studios || 'trunk' ),
		attempts: n,
	};
}

// Turns each Studio version into a commit (git fetch). `local` must be pushed:
// Modal builds Studio from GitHub.
export function resolveStudios( refs, resolve = resolveStudio ) {
	return refs.map( ( ref ) => resolve( ref ) );
}

// How many values each variable takes in a selection.
function axisCounts( sel ) {
	const harnesses = new Set();
	for ( const agent of sel.agents ?? [] ) {
		for ( const mcp of sel.mcp ?? [ false ] )
			if ( ! mcp || AGENTS[ agent ]?.mcp ) harnesses.add( `${ agent }${ mcp ? '+mcp' : '' }` );
	}
	return {
		harness: harnesses.size,
		model: sel.models?.length ?? 0,
		effort: sel.efforts?.length ?? 0,
		studio: sel.studioRefs?.length ?? 0,
	};
}

const AXIS_NAMES = {
	harness: 'harnesses',
	model: 'models',
	effort: 'effort levels',
	studio: 'Studio versions',
};

// What the job compares, in words, and a problem if it compares nothing.
export function describeComparison( sel, compare ) {
	const counts = axisCounts( sel );
	if ( ! compare ) return { text: null, problem: null };
	if ( counts[ compare ] < 2 )
		return { text: null, problem: `Pick two or more ${ AXIS_NAMES[ compare ] } to compare.` };
	const others = Object.keys( counts ).filter( ( a ) => a !== compare && counts[ a ] > 1 );
	const text =
		`Compares ${ AXIS_NAMES[ compare ] }, one table per ` +
		[ 'task', ...others.map( ( a ) => AXIS_NAMES[ a ].replace( /s$/, '' ) ) ].join( ' and ' ) +
		'; everything else is the same in each table.';
	return { text, problem: null };
}

const trialAxis = {
	harness: ( t ) => `${ t.agent }${ t.mcp ? '+mcp' : '' }`,
	model: ( t ) => t.model.key,
	effort: ( t ) => t.effort,
	studio: ( t ) => t.studio.ref,
};

// How many tables of planned trials change only `axis`.
function comparableTables( trials, axis ) {
	const others = Object.keys( trialAxis ).filter( ( a ) => a !== axis );
	const groups = new Map();
	for ( const t of trials ) {
		const key = JSON.stringify( [ t.task.id, ...others.map( ( a ) => trialAxis[ a ]( t ) ) ] );
		if ( ! groups.has( key ) ) groups.set( key, new Set() );
		groups.get( key ).add( trialAxis[ axis ]( t ) );
	}
	return [ ...groups.values() ].filter( ( values ) => values.size > 1 ).length;
}

// The live line under the picker, and why Enter can't go on yet.
export function summarizePick( sel, { index, config, compare } ) {
	const warnings = [];
	const comparison = describeComparison( sel, compare );
	if ( comparison.text ) warnings.push( comparison.text );
	const missing = [ 'tasks', 'models', 'agents', 'efforts', 'studioRefs' ].filter(
		( k ) => ! sel[ k ]?.length
	);
	if ( ! sel.mcp?.length ) missing.push( 'mcp' );
	// Placeholder versions: the count and the estimate don't need their commits.
	const studios = ( sel.studioRefs ?? [] ).map( ( ref ) => ( { ref, sha: null } ) );
	const { trials, skipped } = buildMatrix( { ...sel, studios, mcp: sel.mcp ?? [ false ] } );
	const idle = ( sel.agents ?? [] ).filter(
		( agent ) => ! ( sel.models ?? [] ).some( ( m ) => canRun( agent, m ) )
	);
	for ( const agent of idle )
		warnings.push( `${ AGENTS[ agent ].label } runs none of the picked models.` );
	if ( sel.mcp?.includes( true ) && ( sel.agents ?? [] ).every( ( a ) => ! AGENTS[ a ].mcp ) ) {
		warnings.push( 'The Studio MCP is only added to the CLIs; pick one of them.' );
	}
	const estimate = estimateJob( trials, { index, config } );
	if ( compare && ! comparison.problem && trials.length && ! comparableTables( trials, compare ) ) {
		comparison.problem = `No table would change only the ${ AXIS_NAMES[ compare ].replace(
			/s$/,
			''
		) }: the agents can't run those models.`;
	}
	let why = null;
	if ( missing.length ) why = `Pick at least one: ${ missing.join( ', ' ) }.`;
	else if ( comparison.problem ) why = comparison.problem;
	else if ( ! trials.length ) why = 'These picks make no trials.';
	return {
		trials,
		skipped,
		ok: ! why,
		why,
		line: formatEstimate( estimate ),
		warnings,
		estimate,
	};
}

// The job's trials, with every Studio version turned into a commit Modal can build.
export function planJob( selection, { log = console.log } = {} ) {
	const studios = resolveStudios( selection.studioRefs );
	for ( const studio of studios ) {
		if ( studio.ref === 'local' && ! studio.pushed ) {
			throw new Error(
				"This checkout's commit is not on GitHub, so Modal can't build it. Push it first."
			);
		}
		if ( studio.ref === 'local' && studio.dirty ) {
			log(
				'Note: this checkout has changes in apps/ or packages/ that are not committed; Modal builds the commit only.'
			);
		}
	}
	const { trials, skipped } = buildMatrix( { ...selection, studios } );
	return { trials, skipped, studios };
}

export function printPlan(
	{ trials, skipped, studios },
	estimate,
	compare,
	selection,
	log = console.log
) {
	log(
		`\nStudio versions: ${ studios
			.map( ( s ) => `${ s.ref } (${ s.sha.slice( 0, 8 ) })` )
			.join( ', ' ) }`
	);
	const comparison = describeComparison( selection, compare );
	if ( comparison.text ) log( comparison.text );
	for ( const s of skipped )
		log( `Left out: ${ AGENTS[ s.agent ].label } can't run ${ s.model }.` );
	log( '' );
	for ( const trial of trials ) log( `  ${ trial.id }` );
	log( `\n${ formatEstimate( estimate ) }` );
}
