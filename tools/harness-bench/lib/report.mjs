// Compares trials, one variable at a time. A trial has four variables: the
// harness (agent, with or without the Studio MCP), the model, the effort and
// the Studio version. Each table varies one of them (the axis) and holds the
// other three, and the task, fixed: Studio vs Claude Code on Opus, or Opus vs
// Sol on Studio, never both at once. Each cell is the median over a column's
// successful attempts, with the change against the baseline column.

import { harnessOf } from './config.mjs';

export function median( values ) {
	const list = values
		.filter( ( v ) => typeof v === 'number' && Number.isFinite( v ) )
		.sort( ( a, b ) => a - b );
	if ( ! list.length ) return null;
	const mid = Math.floor( list.length / 2 );
	return list.length % 2 ? list[ mid ] : ( list[ mid - 1 ] + list[ mid ] ) / 2;
}

const kb = ( bytes ) => ( typeof bytes === 'number' ? Math.round( bytes / 102.4 ) / 10 : null );
const secs = ( ms ) => ( ms == null ? null : ms / 1000 );

// [ label, get, better ]: better is 'lower', 'higher' or null (no direction).
export const METRICS = [
	[ 'Agent time (s)', ( r ) => secs( r.time.agentMs ), 'lower' ],
	[ 'Model cost ($)', ( r ) => r.cost?.usd, 'lower' ],
	[ 'Cost-weighted tokens', ( r ) => r.cost?.weightedTokens, 'lower' ],
	[ 'Tokens total', ( r ) => r.tokens.total, 'lower' ],
	[ 'Input', ( r ) => r.tokens.input, 'lower' ],
	[ 'Output', ( r ) => r.tokens.output, 'lower' ],
	[ 'Cache read', ( r ) => r.tokens.cacheRead, 'lower' ],
	[ 'Model requests', ( r ) => r.modelRequests, 'lower' ],
	[ 'Tool calls', ( r ) => r.tools.calls, 'lower' ],
	[ 'Tool errors', ( r ) => r.tools.errors, 'lower' ],
	[ 'MCP calls: Studio', ( r ) => r.tools.mcp?.studio, null ],
	[ 'Images on site', ( r ) => r.images?.count, null ],
	[ 'Images drawn', ( r ) => r.imageGen?.images, null ],
	[ 'Image time (s)', ( r ) => secs( r.imageGen?.ms ), 'lower' ],
	[ 'Blocks', ( r ) => r.blocks?.blocks, null ],
	[ 'Valid blocks %', ( r ) => r.blocks?.validPct, 'higher' ],
	[ 'Classic HTML %', ( r ) => r.blocks?.classicPct, 'lower' ],
	[
		'Classic PHP theme (1 = yes)',
		( r ) => ( r.blocks ? Number( r.blocks.classicTheme ) : null ),
		'lower',
	],
	[ 'Block types used', ( r ) => r.site?.blockUsage?.blockTypes, null ],
	[ 'Inline style= attributes', ( r ) => r.site?.blockUsage?.inlineStyles, 'lower' ],
	[ 'Hard-coded colors', ( r ) => r.site?.blockUsage?.hardColors, 'lower' ],
	[ 'Preset share of colors %', ( r ) => r.site?.blockUsage?.presetColorPct, 'higher' ],
	[ 'Pages measured', ( r ) => r.site?.summary?.pages, null ],
	[ 'Lighthouse performance', ( r ) => r.site?.summary?.performance, 'higher' ],
	[ 'Lighthouse accessibility', ( r ) => r.site?.summary?.accessibility, 'higher' ],
	[ 'Lighthouse best practices', ( r ) => r.site?.summary?.bestPractices, 'higher' ],
	[ 'Lighthouse SEO', ( r ) => r.site?.summary?.seo, 'higher' ],
	[ 'LCP (ms)', ( r ) => r.site?.summary?.lcpMs, 'lower' ],
	[ 'CLS', ( r ) => r.site?.summary?.cls, 'lower' ],
	[ 'TBT (ms)', ( r ) => r.site?.summary?.tbtMs, 'lower' ],
	[ 'Page weight (KB)', ( r ) => kb( r.site?.summary?.totalBytes ), 'lower' ],
	[ 'Custom CSS (KB)', ( r ) => kb( r.site?.summary?.customCssBytes ), 'lower' ],
	[ 'Custom JS (KB)', ( r ) => kb( r.site?.summary?.customJsBytes ), 'lower' ],
	[ 'TTFB (ms)', ( r ) => r.site?.summary?.ttfbMs, 'lower' ],
	[ 'Load on Slow 4G (ms)', ( r ) => r.site?.summary?.loadMs, 'lower' ],
];

export const fmt = ( v ) => {
	if ( v == null ) return 'n/a';
	if ( Number.isInteger( v ) ) return v.toLocaleString( 'en-US' );
	return v < 10 ? v.toFixed( 2 ) : v.toFixed( 1 );
};

// The change of `value` against `base`, as a percent.
export function change( value, base ) {
	if ( value == null || base == null || base === 0 ) return null;
	return ( ( value - base ) / base ) * 100;
}

export const fmtChange = ( pct ) =>
	pct == null ? '' : `${ pct > 0 ? '+' : '' }${ pct.toFixed( 0 ) }%`;

// A trial run again (same id) replaces the earlier one.
function latestTrials( records ) {
	const byId = new Map();
	for ( const r of records ) byId.set( `${ r.job }|${ r.trialId }`, r );
	return [ ...byId.values() ];
}

export const AXES = {
	harness: { label: 'Harness', of: ( r ) => harnessOf( { agent: r.agent.id, mcp: r.agent.mcp } ) },
	model: { label: 'Model', of: ( r ) => r.model.key },
	effort: { label: 'Effort', of: ( r ) => r.effort.requested },
	studio: { label: 'Studio version', of: ( r ) => r.studio.ref },
};

const ORDER = {
	harness: [ 'studio', 'cli', 'cli+mcp' ],
	effort: [ 'low', 'medium', 'high' ],
};
const rank = ( axis, value ) => {
	const i = ORDER[ axis ]?.indexOf( value ) ?? -1;
	return i === -1 ? Infinity : i;
};

// The axes along which the trials differ.
export function varyingAxes( records ) {
	return Object.keys( AXES ).filter(
		( axis ) => new Set( records.map( AXES[ axis ].of ) ).size > 1
	);
}

// The tables for one axis: trials that match on the task and every other
// variable, split by their value on the axis. Only tables with two columns or
// more compare anything. `baseline` names the column to compare against
// (default: the first, so Studio for the harness axis).
export function groupTrials( records, { axis = 'harness', baseline } = {} ) {
	const trials = latestTrials( records );
	const fixedAxes = Object.keys( AXES ).filter( ( a ) => a !== axis );
	const groups = new Map();
	for ( const r of trials ) {
		const fixed = Object.fromEntries( fixedAxes.map( ( a ) => [ a, AXES[ a ].of( r ) ] ) );
		const key = JSON.stringify( [ r.task.id, fixed ] );
		if ( ! groups.has( key ) ) groups.set( key, { task: r.task.id, fixed, byValue: new Map() } );
		const value = AXES[ axis ].of( r );
		const group = groups.get( key );
		if ( ! group.byValue.has( value ) ) group.byValue.set( value, [] );
		group.byValue.get( value ).push( r );
	}
	return [ ...groups.values() ]
		.filter( ( group ) => group.byValue.size > 1 )
		.map( ( group ) => {
			const columns = [ ...group.byValue.entries() ]
				.map( ( [ value, list ] ) => {
					const ok = list.filter( ( r ) => r.success );
					const cells = Object.fromEntries(
						METRICS.map( ( [ label, get ] ) => [ label, median( ok.map( get ) ) ] )
					);
					// A harness column names its agent: `cli` is Claude Code for Opus, Codex for Sol.
					const label =
						axis === 'harness'
							? [
									...new Set( list.map( ( r ) => r.agent.id + ( r.agent.mcp ? '+mcp' : '' ) ) ),
							  ].join( '/' )
							: value;
					return { value, label, trials: list, ok: ok.length, cells };
				} )
				.sort(
					( a, b ) =>
						rank( axis, a.value ) - rank( axis, b.value ) ||
						String( a.value ).localeCompare( b.value )
				);
			const base = columns.find( ( c ) => c.value === baseline ) ?? columns[ 0 ];
			return { axis, task: group.task, fixed: group.fixed, columns, baseline: base.value };
		} );
}

export const describeFixed = ( fixed ) =>
	Object.entries( fixed )
		.map( ( [ axis, value ] ) => `${ AXES[ axis ].label.toLowerCase() } ${ value }` )
		.join( ', ' );

// One section per axis the trials vary on (or the `axes` asked for).
export function buildMarkdown( records, { title = 'Studio bench', axes, baseline } = {} ) {
	const lines = [ `# ${ title }`, '' ];
	const chosen = axes?.length ? axes : varyingAxes( records );
	if ( ! chosen.length )
		lines.push( 'The trials differ in no variable, so there is nothing to compare yet.', '' );
	for ( const axis of chosen ) {
		const groups = groupTrials( records, { axis, baseline } );
		if ( ! groups.length ) continue;
		lines.push( `## By ${ AXES[ axis ].label.toLowerCase() }`, '' );
		for ( const group of groups ) {
			const { columns } = group;
			lines.push( `### ${ group.task } · ${ describeFixed( group.fixed ) }`, '' );
			lines.push(
				`Change is against \`${
					columns.find( ( c ) => c.value === group.baseline ).label
				}\`. Medians over successful trials.`,
				''
			);
			lines.push( `| Metric | ${ columns.map( ( c ) => `\`${ c.label }\`` ).join( ' | ' ) } |` );
			lines.push( `|---|${ columns.map( () => '---:' ).join( '|' ) }|` );
			lines.push(
				`| Trials OK | ${ columns
					.map( ( c ) => `${ c.ok }/${ c.trials.length }` )
					.join( ' | ' ) } |`
			);
			const base = columns.find( ( c ) => c.value === group.baseline );
			for ( const [ label ] of METRICS ) {
				const cells = columns.map( ( c ) => {
					const value = c.cells[ label ];
					const delta = c === base ? '' : fmtChange( change( value, base.cells[ label ] ) );
					return delta ? `${ fmt( value ) } (${ delta })` : fmt( value );
				} );
				if ( cells.every( ( cell ) => cell === 'n/a' ) ) continue;
				lines.push( `| ${ label } | ${ cells.join( ' | ' ) } |` );
			}
			const problems = columns.flatMap( ( c ) => c.trials ).filter( ( r ) => r.problems.length );
			if ( problems.length ) {
				lines.push( '', 'Problems:' );
				for ( const r of problems ) lines.push( `- ${ r.trialId }: ${ r.problems.join( '; ' ) }` );
			}
			lines.push( '' );
		}
	}
	lines.push(
		'Each table changes one variable and holds the task and the others fixed. Cost-weighted tokens: the model cost at list price (bench.config.json), counted in plain input tokens. Site numbers: every published page of the site, started alone; Lighthouse mobile defaults, median of 3; TTFB median of 10; load on throttled Slow 4G, median of 3. Medians use successful trials only.'
	);
	return lines.join( '\n' );
}

// The job-level result.json: counts, cost and the comparison tables' medians.
export function jobResult( records, { job } = {} ) {
	const trials = latestTrials( records );
	return {
		job: job ?? trials[ 0 ]?.job ?? null,
		trials: trials.length,
		succeeded: trials.filter( ( r ) => r.success ).length,
		failed: trials.filter( ( r ) => ! r.success ).length,
		costUsd: Math.round( trials.reduce( ( n, r ) => n + ( r.cost?.usd ?? 0 ), 0 ) * 100 ) / 100,
		comparisons: varyingAxes( trials ).flatMap( ( axis ) =>
			groupTrials( trials, { axis } ).map( ( group ) => ( {
				axis,
				task: group.task,
				fixed: group.fixed,
				baseline: group.baseline,
				columns: group.columns.map( ( c ) => ( {
					value: c.value,
					ok: c.ok,
					trials: c.trials.length,
					medians: c.cells,
				} ) ),
			} ) )
		),
	};
}
