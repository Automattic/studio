import { Spinner } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useTerminal } from '@/data/terminals';
import styles from './style.module.css';
import { measureCell, useTerminalLook } from './theme';
import type { TerminalStatus } from '@studio/common/lib/terminal/types';
import type { FitAddon, Ghostty, Terminal } from 'ghostty-web';

let engine: Promise< { ghostty: Ghostty; module: typeof import('ghostty-web') } > | undefined;

// The terminal engine and its WebAssembly core, loaded once, when the first terminal shows.
function loadEngine() {
	engine ??= Promise.all( [
		import( 'ghostty-web' ),
		import( 'ghostty-web/ghostty-vt.wasm?url' ),
	] ).then( async ( [ module, wasm ] ) => ( {
		module,
		ghostty: await module.Ghostty.load( wasm.default ),
	} ) );
	engine.catch( () => {
		engine = undefined;
	} );
	return engine;
}

const getStatusLabel = ( status: TerminalStatus ) =>
	( {
		idle: '',
		working: __( 'Running' ),
		done: __( 'Done' ),
		blocked: __( 'Waiting for you' ),
		error: __( 'Failed' ),
	} )[ status ];

/** What the program in a terminal is doing, for its tab. Nothing while it waits at a prompt. */
export function TerminalStatusMark( { terminalId }: { terminalId: string } ) {
	const status = useTerminal( terminalId ).data?.status ?? 'idle';
	if ( status === 'idle' ) return null;
	const label = getStatusLabel( status );
	return (
		<span className={ styles.status } role="img" aria-label={ label } title={ label }>
			{ status === 'working' ? (
				<Spinner />
			) : (
				<span className={ styles.dot } data-status={ status } />
			) }
		</span>
	);
}

/** One of the host's terminals. The host owns it: this view draws its output and sends keys. */
export function TerminalView( {
	terminalId,
	active,
	onTitleChange,
}: {
	terminalId: string;
	active: boolean;
	onTitleChange?: ( title: string | null ) => void;
} ) {
	const terminals = useConnector().terminals;
	const { data: info, isPending } = useTerminal( terminalId );
	const root = useRef< HTMLDivElement >( null );
	const screen = useRef< HTMLDivElement >( null );
	const look = useTerminalLook( root );
	const view = useRef< { terminal: Terminal; fit: FitAddon } | null >( null );
	const [ failed, setFailed ] = useState( false );
	const gone = ! isPending && ! info;

	const title = info?.title;
	useEffect( () => {
		if ( title ) onTitleChange?.( title );
	}, [ title, onTitleChange ] );

	useEffect( () => {
		const element = screen.current;
		if ( ! terminals || ! element || ! look || gone ) return;
		let disposed = false;
		let terminal: Terminal | undefined;
		// Where the output on screen ends in the terminal's whole output. Unknown until the snapshot.
		let end = -1;
		const early: Array< { data: string; offset: number } > = [];
		const write = ( { data, offset }: { data: string; offset: number } ) => {
			const seen = end - offset;
			if ( seen >= data.length ) return;
			terminal?.write( seen > 0 ? data.slice( seen ) : data );
			end = offset + data.length;
		};
		const unsubscribe = terminals.onEvent( ( event ) => {
			if ( event.type !== 'data' || event.id !== terminalId ) return;
			if ( end < 0 ) early.push( event );
			else write( event );
		} );
		void ( async () => {
			try {
				const { module, ghostty } = await loadEngine();
				if ( disposed ) return;
				terminal = new module.Terminal( {
					ghostty,
					theme: look.theme,
					fontFamily: look.fontFamily,
					fontSize: look.fontSize,
					cursorBlink: true,
					scrollback: 2000,
				} );
				const fit = new module.FitAddon();
				terminal.loadAddon( fit );
				terminal.open( element );
				const cell = measureCell( look );
				if ( cell && terminal.renderer ) {
					Object.assign( terminal.renderer, { measureFont: () => cell } );
					terminal.renderer.remeasureFont();
					terminal.renderer.resize( terminal.cols, terminal.rows );
				}
				terminal.onData( ( data ) => terminals.write( terminalId, data ) );
				terminal.onResize( ( { cols, rows } ) => terminals.resize( terminalId, cols, rows ) );
				view.current = { terminal, fit };
				if ( element.clientWidth && element.clientHeight ) {
					fit.fit();
					// A new shell waits for this size, also when the fit changed nothing.
					terminals.resize( terminalId, terminal.cols, terminal.rows );
				}
				const snapshot = await terminals.snapshot( terminalId );
				if ( disposed || ! snapshot ) return;
				// The engine fails on an empty write, and a new shell has printed nothing yet.
				if ( snapshot.output ) {
					terminal.write( snapshot.output );
				}
				end = snapshot.end;
				early.splice( 0 ).forEach( write );
			} catch ( error ) {
				console.error( 'Failed to show the terminal:', error );
				if ( ! disposed ) setFailed( true );
			}
		} )();
		return () => {
			disposed = true;
			unsubscribe();
			view.current = null;
			terminal?.dispose();
			element.replaceChildren();
		};
	}, [ terminals, terminalId, look, gone ] );

	// A hidden tab has no size, so the terminal keeps its last one until it shows again.
	useEffect( () => {
		const element = screen.current;
		if ( ! active || ! element ) return;
		const fit = () => {
			if ( element.clientWidth && element.clientHeight ) view.current?.fit.fit();
		};
		const observer = new ResizeObserver( fit );
		observer.observe( element );
		fit();
		view.current?.terminal.focus();
		return () => observer.disconnect();
	}, [ active, look ] );

	const ended = info && info.exitCode !== null;
	return (
		<div
			ref={ root }
			className={ styles.root }
			style={ { backgroundColor: look?.theme.background } }
			data-terminal-view
		>
			{ gone || failed ? (
				<p className={ styles.empty } role={ failed ? 'alert' : undefined }>
					{ failed
						? __( 'WordPress Studio could not show this terminal.' )
						: __( 'This terminal is closed.' ) }
				</p>
			) : (
				<div
					ref={ screen }
					className={ styles.screen }
					role="application"
					aria-label={ title ?? __( 'Terminal' ) }
				/>
			) }
			{ ended && ! gone && (
				<p className={ styles.note } role="status">
					{ sprintf(
						/* translators: %d is the exit status of a program, a number. */
						__( 'The process ended with exit status %d.' ),
						info.exitCode ?? 0
					) }
				</p>
			) }
		</div>
	);
}
