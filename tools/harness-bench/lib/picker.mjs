// One screen to pick a job: what it compares, then tasks, models, agents,
// Studio MCP, effort, Studio versions and attempts, with the trial count and the cost
// estimate under it, updated on every key.
//
//   ↑ ↓ move · space pick · a all/none in a section · ← → attempts · enter go
import {
	createPrompt,
	isDownKey,
	isEnterKey,
	isSpaceKey,
	isUpKey,
	useKeypress,
	usePrefix,
	useState,
} from '@inquirer/core';

const bold = ( s ) => `\x1b[1m${ s }\x1b[22m`;
const dim = ( s ) => `\x1b[2m${ s }\x1b[22m`;
const cyan = ( s ) => `\x1b[36m${ s }\x1b[39m`;
const yellow = ( s ) => `\x1b[33m${ s }\x1b[39m`;

// Rows: one per option, in section order. An option with `action` ends the
// prompt with that action instead of toggling (to add a task or a version).
function rowsOf( sections ) {
	return sections.flatMap( ( section ) =>
		section.options.map( ( option ) => ( { section: section.id, ...option } ) )
	);
}

function initialPicked( sections ) {
	return Object.fromEntries(
		sections.map( ( s ) => [
			s.id,
			s.options.filter( ( o ) => o.checked && ! o.action ).map( ( o ) => o.value ),
		] )
	);
}

function toggle( picked, section, value, single = false ) {
	if ( single ) return { ...picked, [ section ]: [ value ] };
	const list = picked[ section ] ?? [];
	return {
		...picked,
		[ section ]: list.includes( value ) ? list.filter( ( v ) => v !== value ) : [ ...list, value ],
	};
}

function toggleAll( picked, section ) {
	const values = section.options.filter( ( o ) => ! o.action ).map( ( o ) => o.value );
	const all = values.every( ( v ) => picked[ section.id ]?.includes( v ) );
	return { ...picked, [ section.id ]: all ? [] : values };
}

// config: { message, sections, attempts, summarize( picked, attempts ) → { line, warnings, ok } }
export const matrixPicker = createPrompt( ( config, done ) => {
	const rows = rowsOf( config.sections );
	const [ cursor, setCursor ] = useState( config.cursor ?? 0 );
	const [ picked, setPicked ] = useState( config.picked ?? initialPicked( config.sections ) );
	const [ attempts, setAttempts ] = useState( config.attempts ?? 1 );
	const [ status, setStatus ] = useState( 'idle' );
	const [ error, setError ] = useState( null );
	const prefix = usePrefix( { status } );
	const summary = config.summarize( picked, attempts );

	useKeypress( ( key ) => {
		setError( null );
		const row = rows[ cursor ];
		if ( isEnterKey( key ) ) {
			if ( ! summary.ok ) return setError( summary.why ?? 'Pick at least one in each section.' );
			setStatus( 'done' );
			return done( { picked, attempts, cursor } );
		}
		if ( isUpKey( key ) ) return setCursor( ( cursor - 1 + rows.length ) % rows.length );
		if ( isDownKey( key ) ) return setCursor( ( cursor + 1 ) % rows.length );
		if ( key.name === 'right' ) return setAttempts( Math.min( attempts + 1, 20 ) );
		if ( key.name === 'left' ) return setAttempts( Math.max( attempts - 1, 1 ) );
		if ( key.name === 'a' ) {
			const section = config.sections.find( ( s ) => s.id === row.section );
			return section.single ? undefined : setPicked( toggleAll( picked, section ) );
		}
		if ( isSpaceKey( key ) ) {
			if ( row.action ) {
				setStatus( 'done' );
				return done( { picked, attempts, cursor, action: row.action } );
			}
			const single = config.sections.find( ( s ) => s.id === row.section )?.single;
			return setPicked( toggle( picked, row.section, row.value, single ) );
		}
	} );

	if ( status === 'done' )
		return `${ prefix } ${ bold( config.message ) } ${ cyan( summary.line ) }`;
	const lines = [ `${ prefix } ${ bold( config.message ) }` ];
	let index = 0;
	for ( const section of config.sections ) {
		lines.push(
			'',
			`  ${ bold( section.title ) }${ section.note ? dim( `  ${ section.note }` ) : '' }`
		);
		for ( const option of section.options ) {
			const here = index === cursor;
			const on = picked[ section.id ]?.includes( option.value );
			let box = on ? cyan( '◉' ) : '◯';
			if ( section.single ) box = on ? cyan( '●' ) : '○';
			if ( option.action ) box = '+';
			const label = here ? cyan( option.label ) : option.label;
			lines.push(
				`  ${ here ? cyan( '❯' ) : ' ' } ${ box } ${ label }${
					option.hint ? dim( `  ${ option.hint }` ) : ''
				}`
			);
			index++;
		}
	}
	lines.push(
		'',
		`  ${ bold( 'Attempts' ) }  ${ dim( '←' ) } ${ cyan( String( attempts ) ) } ${ dim(
			'→'
		) }${ dim( '  each trial runs this many times' ) }`
	);
	lines.push( '', `  ${ cyan( summary.line ) }` );
	for ( const warning of summary.warnings ?? [] ) lines.push( `  ${ yellow( warning ) }` );
	if ( error ) lines.push( `  ${ yellow( error ) }` );
	lines.push( dim( '  ↑↓ move · space pick · a all/none · ←→ attempts · enter continue' ) );
	return lines.join( '\n' );
} );
