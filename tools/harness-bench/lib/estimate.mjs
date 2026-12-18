// What a job will cost and take, before it starts: each trial's model cost
// and time from the median of past trials like it (same model and agent, then
// the closest match), else the model's `estimateUsd` in bench.config.json.
// Modal's own cost comes from sandbox hours.
import { median } from './report.mjs';

// When no past trial is like it: a site build of the first jobs, rounded up.
const FALLBACK = { usd: 3, wallMs: 20 * 60_000 };

const keys = ( t ) => [
	`${ t.model }|${ t.agent }|${ t.mcp }|${ t.effort }`,
	`${ t.model }|${ t.agent }|${ t.mcp }`,
	`${ t.model }|${ t.agent }`,
	`${ t.model }`,
];

export function historyIndex( records ) {
	const index = new Map();
	for ( const r of records ) {
		if ( ! r.success ) continue;
		const t = {
			model: r.model.key,
			agent: r.agent.id,
			mcp: r.agent.mcp,
			effort: r.effort.requested,
		};
		for ( const key of keys( t ) ) {
			if ( ! index.has( key ) ) index.set( key, [] );
			index.get( key ).push( r );
		}
	}
	return index;
}

function guess( trial, index, config ) {
	const t = {
		model: trial.model.key,
		agent: trial.agent,
		mcp: Boolean( trial.mcp ),
		effort: trial.effort,
	};
	for ( const [ level, key ] of keys( t ).entries() ) {
		const like = index.get( key );
		if ( like?.length ) {
			return {
				usd: median( like.map( ( r ) => r.cost?.usd ) ) ?? FALLBACK.usd,
				wallMs: median( like.map( ( r ) => r.time.wallMs ) ) ?? FALLBACK.wallMs,
				basis: level === 0 ? 'same' : 'similar',
			};
		}
	}
	return {
		usd: config.models?.[ trial.model.key ]?.estimateUsd ?? FALLBACK.usd,
		wallMs: FALLBACK.wallMs,
		basis: 'none',
	};
}

export function estimateJob( trials, { index = new Map(), config = {} } = {} ) {
	const modal = config.modal ?? {};
	const guesses = trials.map( ( trial ) => ( { trial, ...guess( trial, index, config ) } ) );
	const modelUsd = guesses.reduce( ( n, g ) => n + g.usd, 0 );
	const sandboxHours = guesses.reduce( ( n, g ) => n + g.wallMs, 0 ) / 3_600_000;
	const modalUsd = sandboxHours * ( modal.sandboxUsdPerHour ?? 0.35 );
	// Elapsed time: each model's trials share its limit; models run side by side.
	const byModel = new Map();
	for ( const g of guesses )
		byModel.set( g.trial.model.key, [ ...( byModel.get( g.trial.model.key ) ?? [] ), g ] );
	let elapsedMs = 0;
	for ( const [ model, list ] of byModel ) {
		const limit = Math.min(
			modal.maxParallelByModel?.[ model ] ?? Infinity,
			modal.maxParallel ?? 18
		);
		const total = list.reduce( ( n, g ) => n + g.wallMs, 0 );
		elapsedMs = Math.max( elapsedMs, Math.max( ...list.map( ( g ) => g.wallMs ) ), total / limit );
	}
	return {
		trials: trials.length,
		modelUsd,
		modalUsd,
		usd: modelUsd + modalUsd,
		elapsedMs,
		fromHistory: guesses.filter( ( g ) => g.basis !== 'none' ).length,
	};
}

export function formatEstimate( e ) {
	if ( ! e.trials ) return '0 trials';
	const minutes = Math.round( e.elapsedMs / 60_000 );
	const time = minutes >= 90 ? `${ ( minutes / 60 ).toFixed( 1 ) } h` : `${ minutes } min`;
	const basis = e.fromHistory === e.trials ? '' : e.fromHistory ? ', partly guessed' : ', guessed';
	return `${ e.trials } trial${ e.trials === 1 ? '' : 's' } · about $${ e.usd.toFixed(
		e.usd < 10 ? 2 : 0
	) } (models $${ e.modelUsd.toFixed( 2 ) } + Modal $${ e.modalUsd.toFixed(
		2
	) }${ basis }) · about ${ time }`;
}
