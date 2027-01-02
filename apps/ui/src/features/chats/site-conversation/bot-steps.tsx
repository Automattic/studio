import {
	Trace,
	TraceCollapsible,
	TraceCollapsibleContent,
	TraceCollapsibleTrigger,
	TraceDetails,
	TraceLine,
	TraceTitle,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Fragment, memo, useEffect, useState } from 'react';
import { formatElapsed, ToolUseRow } from '../session-view/conversation/trace';
import styles from './style.module.css';
import type { SiteConversation, SiteConversationStatus, SiteToolStep } from '@studio/providers';
import type { BotStepMode } from '@studio/common/lib/user-settings/preferences';

type Message = SiteConversation[ 'messages' ][ number ];
type StepMessage = Message & { step: SiteToolStep };
export interface BotRunSteps {
	id: string;
	agent?: string;
	startedAt: number;
	endedAt: number;
	// When the last step was saved, which can be before the reply.
	lastStepAt: number;
	lastStepId: string;
	running: boolean;
	rows: { id: string; call?: SiteToolStep; result?: SiteToolStep }[];
}

export function groupBotSteps( messages: Message[], status: SiteConversationStatus ) {
	const byReply = new Map< string, BotRunSteps >();
	const standalone = new Map< string, BotRunSteps[] >();
	const runs = new Map< string, { steps: StepMessage[]; reply?: Message } >();
	const replies = new Map< string, Message >();
	for ( const message of messages ) {
		if ( message.step || message.role !== 'assistant' || ! message.runId ) continue;
		const previous = replies.get( message.runId );
		if ( ! previous || ! message.question ) replies.set( message.runId, message );
	}
	// Legacy A2A replies have no run ID. Only attach a reply when the preceding
	// steps identify a single candidate run for that bot since the last message.
	const candidates = new Set< string >();
	for ( const message of messages ) {
		if ( message.step ) {
			const key = message.runId ?? `step:${ message.step.callId ?? message.id }`;
			if ( ! runs.has( key ) ) runs.set( key, { steps: [], reply: replies.get( key ) } );
			const run = runs.get( key )!;
			run.steps.push( message as StepMessage );
			candidates.add( key );
		} else if ( message.role === 'assistant' ) {
			const key =
				message.runId ?? ( candidates.size === 1 ? candidates.values().next().value : undefined );
			const run = key === undefined ? undefined : runs.get( key );
			if ( run && ( message.runId || ! message.agent || message.agent === run.steps[ 0 ].agent ) ) {
				if ( ! run.reply || ( run.reply.question && ! message.question ) ) run.reply = message;
			}
			candidates.clear();
		} else {
			candidates.clear();
		}
	}
	const activeRuns = new Set( status.activity?.map( ( { run_id } ) => run_id ) );
	if ( ! status.activity && status.activeAgents?.length ) {
		// Legacy status only identifies the bot, so use its latest run in the transcript.
		const latestRuns = new Map< string, string >();
		for ( const { agent, runId, step, id } of messages ) {
			if ( agent && ( runId || step ) ) {
				latestRuns.set( agent, runId ?? `step:${ step?.callId ?? id }` );
			}
		}
		for ( const agent of status.activeAgents ) {
			const run = latestRuns.get( agent );
			if ( run ) activeRuns.add( run );
		}
	}
	let previous: string | undefined;
	const anchors = new Map< string, string >();
	for ( const message of messages ) {
		if ( ! message.step ) previous = message.id;
		else anchors.set( message.id, previous ?? '' );
	}
	const stamp = ( value?: string ) => Date.parse( value ?? '' );
	for ( const [ key, { steps, reply } ] of runs ) {
		const first = steps[ 0 ];
		const last = steps.at( -1 )!;
		const paired = new Map< string, BotRunSteps[ 'rows' ][ number ] >();
		for ( const { id, step } of steps ) {
			const pair = step.callId ?? id;
			const row = paired.get( pair ) ?? { id };
			row[ step.kind ] = step;
			paired.set( pair, row );
		}
		const group: BotRunSteps = {
			id: key || first.id,
			agent: first.agent,
			startedAt: stamp( first.createdAt ),
			endedAt: stamp( reply?.createdAt ?? last.createdAt ),
			lastStepAt: stamp( last.createdAt ),
			lastStepId: last.id,
			running: activeRuns.has( key ),
			rows: [ ...paired.values() ],
		};
		if ( reply ) byReply.set( reply.id, group );
		else {
			const anchor = anchors.get( last.id )!;
			const groups = standalone.get( anchor ) ?? [];
			groups.push( group );
			standalone.set( anchor, groups );
		}
	}
	return { byReply, standalone };
}

// A summary moves to the reply when it arrives, which mounts it again.
const openRuns = new Set< string >();

export const BotSteps = memo( function BotSteps( {
	group,
	mode,
}: {
	group: BotRunSteps;
	mode: BotStepMode;
} ) {
	const { id, rows, running } = group;
	const [ open, setOpen ] = useState( () => openRuns.has( id ) );
	const changeOpen = ( next: boolean ) => {
		if ( next ) openRuns.add( id );
		else openRuns.delete( id );
		setOpen( next );
	};
	const showSummary = mode === 'summary';
	const [ now, setNow ] = useState( Date.now );
	useEffect( () => {
		if ( ! running || ! showSummary ) return;
		const update = () => setNow( Date.now() );
		update();
		const timer = window.setInterval( update, 1000 );
		return () => window.clearInterval( timer );
	}, [ running, showSummary ] );
	const end = running ? now : group.endedAt;
	const seconds = Math.max( 0, Math.floor( ( end - group.startedAt ) / 1000 ) );
	const count = sprintf(
		/* translators: %d: number of steps. */ _n( '%d step', '%d steps', rows.length ),
		rows.length
	);
	const heading = Number.isFinite( seconds )
		? sprintf(
				/* translators: %1$s: elapsed time, %2$s: number of steps. */
				running ? __( 'Working for %1$s · %2$s' ) : __( 'Worked for %1$s · %2$s' ),
				formatElapsed( seconds ),
				count
		  )
		: count;
	const failures =
		mode === 'always' || ( showSummary && open )
			? []
			: rows.filter( ( { result } ) => result?.success === false );
	if ( ! showSummary && mode !== 'always' && ! failures.length ) return null;
	const withheld = ( visible: typeof rows ) =>
		visible.some( ( { call, result } ) => call?.withheld || result?.withheld ) && (
			<TraceDetails>
				{ __( 'Only the person who asked and site admins can see the details.' ) }
			</TraceDetails>
		);
	const renderRows = ( visible: typeof rows ) => [
		...visible.map( ( { id, call, result } ) => (
			<ToolUseRow
				key={ id }
				// Bots name their tools in lowercase, such as `bash`.
				name={ ( call?.name ?? result?.name ?? '' ).replace( /^[a-z]/, ( letter ) =>
					letter.toUpperCase()
				) }
				isRunning={ running }
				result={ result && { text: result.output ?? '', isError: result.success === false } }
				siteStep={ {
					label: call?.label ?? result?.label ?? __( 'Tool step' ),
					withheld: !! ( call?.withheld || result?.withheld ),
					input: call?.input,
				} }
			/>
		) ),
		<Fragment key="withheld">{ withheld( visible ) }</Fragment>,
	];
	return (
		<Trace className={ styles.botSteps }>
			{ showSummary && (
				<TraceCollapsible open={ open } onOpenChange={ changeOpen }>
					<TraceCollapsibleTrigger>
						<TraceLine>
							<TraceTitle>{ heading }</TraceTitle>
						</TraceLine>
					</TraceCollapsibleTrigger>
					<TraceCollapsibleContent>{ renderRows( rows ) }</TraceCollapsibleContent>
				</TraceCollapsible>
			) }
			{ renderRows( mode === 'always' ? rows : failures ) }
		</Trace>
	);
} );
