// From what was picked (in the picker or with flags) to the job's trials.
import { AGENTS, EFFORTS, HARNESSES, harnessOf } from './config.mjs';
import { catalogModels, findModel } from './models.mjs';
import { estimateJob, formatEstimate } from './estimate.mjs';
import { buildMatrix } from './plan.mjs';
import { resolveStudio } from './studio-builds.mjs';

const list = ( csv ) =>
	String( csv ?? '' )
		.split( ',' )
		.map( ( s ) => s.trim() )
		.filter( Boolean );

const DEFAULT_HARNESSES = 'studio,cli';

// Checks names against the config, the model catalog and the task library;
// returns the pieces. A model is a bench.config.json key or any catalog id.
export function parseSelection(
	{ tasks: taskIds, models: modelNames, harnesses, efforts, studios, attempts = 1 },
	{ config, tasks, models = catalogModels( config ) }
) {
	const unknown = ( kind, names, known, hint = known.join( ', ' ) ) => {
		const bad = names.filter( ( n ) => ! known.includes( n ) );
		if ( bad.length ) throw new Error( `Unknown ${ kind }: ${ bad.join( ', ' ) }. ${ hint }` );
	};
	const taskList = list( taskIds );
	unknown(
		'task',
		taskList,
		tasks.map( ( t ) => t.id ),
		`Known: ${ tasks.map( ( t ) => t.id ).join( ', ' ) }.`
	);
	const modelList = list( modelNames ).map( ( name ) => {
		const model = findModel( name, config, models );
		if ( ! model ) throw new Error( `Unknown model: ${ name }. See \`studio-bench models\`.` );
		return model;
	} );
	const harnessList = list( harnesses || DEFAULT_HARNESSES );
	unknown(
		'harness',
		harnessList,
		Object.keys( HARNESSES ),
		`Known: ${ Object.keys( HARNESSES ).join( ', ' ) }.`
	);
	const effortList = list( efforts || config.effort || 'medium' );
	unknown( 'effort', effortList, EFFORTS, `Known: ${ EFFORTS.join( ', ' ) }.` );
	const n = Number( attempts );
	if ( ! Number.isInteger( n ) || n < 1 )
		throw new Error( `Attempts must be a whole number from 1, not "${ attempts }".` );
	return {
		tasks: tasks.filter( ( t ) => taskList.includes( t.id ) ),
		models: modelList,
		harnesses: harnessList,
		efforts: effortList,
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
	return {
		harness: sel.harnesses?.length ?? 0,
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
	harness: ( t ) => harnessOf( t ),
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
	const missing = [ 'tasks', 'models', 'harnesses', 'efforts', 'studioRefs' ].filter(
		( k ) => ! sel[ k ]?.length
	);
	// Placeholder versions: the count and the estimate don't need their commits.
	const studios = ( sel.studioRefs ?? [] ).map( ( ref ) => ( { ref, sha: null } ) );
	const { trials, skipped } = buildMatrix( { ...sel, studios } );
	for ( const s of skipped ) warnings.push( skippedText( s, sel.models ) );
	const estimate = estimateJob( trials, { index, config } );
	if ( compare && ! comparison.problem && trials.length && ! comparableTables( trials, compare ) ) {
		comparison.problem = `No table would change only the ${ AXIS_NAMES[ compare ].replace(
			/s$/,
			''
		) }: every model's maker needs a CLI here.`;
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

function skippedText( { harness, model }, models = [] ) {
	const m = models.find( ( x ) => x.key === model );
	return `${
		m?.label ?? model
	} has no CLI of its maker here, so it runs only in WordPress Studio (not "${
		HARNESSES[ harness ].label
	}").`;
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

// What will run, as a table: a row per model, a column per harness (and per
// effort and version when the job has several), each cell the agent and its
// number of trials (tasks × attempts).
export function planMatrix( trials ) {
	const efforts = [ ...new Set( trials.map( ( t ) => t.effort ) ) ];
	const refs = [ ...new Set( trials.map( ( t ) => t.studio.ref ) ) ];
	const columnOf = ( t ) =>
		[
			HARNESSES[ harnessOf( t ) ].label,
			efforts.length > 1 ? t.effort : null,
			refs.length > 1 ? t.studio.ref : null,
		]
			.filter( Boolean )
			.join( ' · ' );
	const columns = [];
	const rows = new Map();
	for ( const t of trials ) {
		const column = columnOf( t );
		if ( ! columns.includes( column ) ) columns.push( column );
		const row = t.model.label ?? t.model.key;
		if ( ! rows.has( row ) ) rows.set( row, new Map() );
		const cells = rows.get( row );
		const cell = cells.get( column ) ?? { agent: AGENTS[ t.agent ].label, count: 0 };
		cell.count++;
		cells.set( column, cell );
	}
	return {
		columns,
		rows: [ ...rows.entries() ].map( ( [ model, cells ] ) => ( {
			model,
			cells: columns.map( ( c ) => cells.get( c ) ?? null ),
		} ) ),
		tasks: [ ...new Set( trials.map( ( t ) => t.task.id ) ) ],
		attempts: Math.max( 0, ...trials.map( ( t ) => t.attempt ) ),
		trials: trials.length,
	};
}

export function formatMatrix( matrix ) {
	const cellText = ( cell, column ) => {
		if ( ! cell ) return '-';
		const studio = column.startsWith( HARNESSES.studio.label );
		return studio ? `${ cell.count }` : `${ cell.agent } ${ cell.count }`;
	};
	const table = [
		[ 'Model', ...matrix.columns ],
		...matrix.rows.map( ( row ) => [
			row.model,
			...row.cells.map( ( cell, i ) => cellText( cell, matrix.columns[ i ] ) ),
		] ),
	];
	const widths = table[ 0 ].map( ( _, i ) => Math.max( ...table.map( ( r ) => r[ i ].length ) ) );
	const line = ( r ) =>
		'  ' +
		r
			.map( ( v, i ) => v.padEnd( widths[ i ] ) )
			.join( '   ' )
			.trimEnd();
	return [
		line( table[ 0 ] ),
		'  ' + widths.map( ( w ) => '-'.repeat( w ) ).join( '   ' ),
		...table.slice( 1 ).map( line ),
		'',
		`  Each cell: trials, ${ matrix.tasks.length } task${
			matrix.tasks.length > 1 ? 's' : ''
		} (${ matrix.tasks.join( ', ' ) }) × ${ matrix.attempts } attempt${
			matrix.attempts > 1 ? 's' : ''
		}.`,
	].join( '\n' );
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
	for ( const s of skipped ) log( `Left out: ${ skippedText( s, selection.models ) }` );
	log( '' );
	log( formatMatrix( planMatrix( trials ) ) );
	log( `\n${ formatEstimate( estimate ) }` );
}
