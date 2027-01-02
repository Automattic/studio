import { getAiSkillCommands } from '@studio/agent/protocol/slash-commands';
import { getSkillDisplayName } from '@studio/common/lib/skill-draft';
import {
	CodeBlock,
	CollapsiblePanel,
	Spinner,
	Trace,
	TraceButton as TraceTrigger,
	TraceCollapsible,
	TraceCollapsibleTrigger,
	TraceCollapsibleContent,
	TraceDetails,
	TraceLine,
	TraceTitle,
	TraceIcon,
} from '@studio/ds';
import { CircleAlertIcon, CircleStopIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';

import { memo, useEffect, useId, useState, type ReactNode } from 'react';
import { canJoinBubbles } from '@/features/chats/session-view/conversation/joined';
import { getToolDisplay } from '@/features/chats/session-view/conversation/trace/tool-display';
import styles from './style.module.css';
import type { TurnActivity } from '@/features/chats/session-view/conversation/transcript-items';
import type { NormalizedToolResult } from '@studio/agent/protocol/tools';

// "Performance audit" for Studio's `need-for-speed`, "Lookbook post" for the user's `lookbook-post`.
const getSkillTitle = ( name: string ) =>
	getAiSkillCommands().find( ( command ) => command.name === name )?.displayName ??
	getSkillDisplayName( name );

export const ToolUseRow = memo( function ToolUseRow( {
	name,
	input,
	result,
	isRunning,
	siteStep,
}: {
	name: string;
	input?: Record< string, unknown >;
	result?: NormalizedToolResult;
	isRunning: boolean;
	siteStep?: { label: string; withheld: boolean; input?: unknown };
} ) {
	const display = getToolDisplay( name, siteStep ? undefined : input );
	const [ toggledOpen, setToggledOpen ] = useState< boolean | null >( null );
	const expanded = toggledOpen ?? ( ! siteStep && result?.isError === true );
	const withheld = siteStep?.withheld;
	const inputText = siteStep
		? expanded && ! withheld && siteStep.input != null
			? typeof siteStep.input === 'string'
				? siteStep.input
				: JSON.stringify( siteStep.input, null, 2 )
			: ''
		: display.inputText;
	const { Icon } = display;
	const resultText = ! withheld ? result?.text?.trim() ?? '' : '';
	// A skill's result is its instructions, which are for the agent: the row shows what the
	// skill is. An error is still shown.
	const hasOutput =
		resultText.length > 0 && ( siteStep || name !== 'Skill' || result?.isError === true );
	const hasInput = siteStep ? ! withheld && siteStep.input != null : inputText.length > 0;
	const hasDiff = Boolean( result?.diff );
	const skill = result?.skill;
	const hasExpandableDetails = hasInput || hasOutput || hasDiff || !! skill;
	const running = isRunning && ! result;
	const label =
		siteStep?.label ??
		( display.detail ? `${ display.label } ${ display.detail }` : display.label );
	const state =
		siteStep &&
		( result?.isError
			? __( 'Failed' )
			: running
			? __( 'Running' )
			: ! result
			? __( 'No result' )
			: undefined );
	const line = (
		<TraceLine status={ running ? 'running' : siteStep && result?.isError ? 'error' : undefined }>
			<TraceIcon className={ styles.toolIcon }>
				{ result?.isError ? (
					<CircleAlertIcon />
				) : result ? (
					<Icon />
				) : running ? (
					<Spinner aria-hidden="true" />
				) : (
					<CircleStopIcon />
				) }
			</TraceIcon>
			<TraceTitle
				className={ clsx( running && ! siteStep && 'studio-shimmer' ) }
				title={ siteStep ? label : undefined }
			>
				{ label }
			</TraceTitle>
			{ state && <span className={ styles.toolState }>{ state }</span> }
		</TraceLine>
	);

	return (
		<TraceCollapsible
			data-trace-row
			open={ hasExpandableDetails && expanded }
			onOpenChange={ setToggledOpen }
		>
			{ hasExpandableDetails ? (
				<TraceCollapsibleTrigger className={ styles.toolTrigger }>{ line }</TraceCollapsibleTrigger>
			) : (
				line
			) }
			<TraceCollapsibleContent className={ styles.toolDetails }>
				{ expanded && (
					<>
						{ hasInput ? (
							<CodeBlock
								variant="plain"
								code={ inputText }
								language={ name === 'wp_cli' || name === 'Bash' ? 'shell' : 'json' }
							/>
						) : null }
						{ skill ? (
							<p className={ styles.toolSkill }>
								<span className={ styles.toolSkillName }>{ getSkillTitle( skill.name ) }</span>
								{ skill.description }
							</p>
						) : null }
						{ hasOutput ? <pre className={ styles.toolOutput }>{ resultText }</pre> : null }
						{ hasDiff ? (
							<CodeBlock
								variant="plain"
								code={ result!.diff!.replace( /\n$/, '' ) }
								language="diff"
							/>
						) : null }
					</>
				) }
			</TraceCollapsibleContent>
		</TraceCollapsible>
	);
} );

function isPersistentItem( item: TurnActivity[ 'items' ][ number ] ) {
	return (
		item.kind === 'user-text' ||
		item.kind === 'agent-question-batch' ||
		item.kind === 'chat-artifact' ||
		item.kind === 'assistant-text'
	);
}

export function hasStandaloneStatus( status: TurnActivity[ 'status' ] ) {
	return status === 'running' || status === 'error';
}

const COUNT_THRESHOLD_SECONDS = 10;

export function formatElapsed( totalSeconds: number ) {
	const hours = Math.floor( totalSeconds / 3600 );
	const minutes = Math.floor( ( totalSeconds % 3600 ) / 60 );
	const seconds = totalSeconds % 60;
	if ( hours > 0 ) {
		/* translators: %1$d: hours, %2$d: minutes. */
		return sprintf( __( '%1$dh %2$dm' ), hours, minutes );
	}
	if ( minutes > 0 ) {
		/* translators: %1$d: minutes, %2$d: seconds. */
		return sprintf( __( '%1$dm %2$ds' ), minutes, seconds );
	}
	/* translators: %d: seconds. */
	return sprintf( __( '%ds' ), seconds );
}

/** The status a chat shows before its first turn can start, such as while its preview site starts. */
export function StartingActivity( { label }: { label: string } ) {
	return (
		<Trace className={ styles.activity } role="status">
			<TraceLine className={ styles.activityHeading }>
				<TraceTitle className="studio-shimmer">{ label }</TraceTitle>
			</TraceLine>
		</Trace>
	);
}

export const TurnActivityLine = memo( function TurnActivityLine( {
	activity: { startedAt, endedAt, status, items },
	result,
	waitingOnUser,
	progressMessage,
	renderItems,
	lastMessageKey,
	itemsClassName,
	revealMessage,
}: {
	activity: TurnActivity;
	result?: { label: string; details: ReactNode };
	revealMessage?: { entryId: string; request: number };
	waitingOnUser: boolean;
	progressMessage: string | null;
	lastMessageKey?: string;
	itemsClassName?: string;
	renderItems?: (
		items: TurnActivity[ 'items' ],
		lastMessageKey: string | undefined,
		visibleItems: TurnActivity[ 'items' ]
	) => ReactNode;
} ) {
	const running = status === 'running';
	const waiting = running && waitingOnUser;
	const hasProgress = running && Boolean( progressMessage?.trim() );
	const panelId = useId();
	const sections: Array< { key: string; items: TurnActivity[ 'items' ]; persistent: boolean } > =
		[];
	if ( result ) sections.push( { key: 'result', items: [], persistent: false } );
	for ( const item of items ) {
		const previous = sections[ sections.length - 1 ];
		const persistent = !! isPersistentItem( item );
		if ( ! persistent && previous && ! previous.persistent ) {
			previous.items.push( item );
		} else {
			sections.push( { key: item.key, items: [ item ], persistent } );
		}
	}
	const controls = sections
		.filter( ( section ) => ! section.persistent )
		.map( ( section ) => `${ panelId }-${ section.key }` )
		.join( ' ' );
	const hasDetails = controls.length > 0;
	const showHeading = hasDetails || hasStandaloneStatus( status );
	const working = running && ! waiting;
	const [ disclosure, setDisclosure ] = useState( { running, waiting, open: false } );
	if ( disclosure.running !== running || disclosure.waiting !== waiting ) {
		setDisclosure( { running, waiting, open: false } );
	}
	useEffect( () => {
		if (
			revealMessage &&
			items.some( ( item ) => 'entryId' in item && item.entryId === revealMessage.entryId )
		)
			setDisclosure( { running, waiting, open: true } );
	}, [ revealMessage, items, running, waiting ] );
	const [ now, setNow ] = useState( Date.now );
	useEffect( () => {
		if ( ! running ) {
			return;
		}
		setNow( Date.now() );
		const timer = window.setInterval( () => setNow( Date.now() ), 1000 );
		return () => window.clearInterval( timer );
	}, [ running ] );
	const end = running ? now : endedAt;
	const seconds =
		startedAt === null || end === null
			? null
			: Math.max( 0, Math.floor( ( end - startedAt ) / 1000 ) );
	const duration = formatElapsed( seconds ?? 0 );
	const showCount = seconds !== null && seconds >= COUNT_THRESHOLD_SECONDS;
	const expanded =
		disclosure.running === running && disclosure.waiting === waiting && disclosure.open;
	const visibleItems = expanded || ! hasDetails ? items : items.filter( isPersistentItem );
	const label = waiting
		? showCount
			? sprintf(
					/* translators: %s: elapsed time, e.g. "12s" or "1m 5s". */
					__( 'Waiting for %s' ),
					duration
			  )
			: __( 'Waiting' )
		: running
		? showCount
			? sprintf(
					/* translators: %s: elapsed time, e.g. "12s" or "1m 5s". */
					__( 'Working for %s' ),
					duration
			  )
			: __( 'Working' )
		: ! showCount
		? { success: __( 'Worked' ), interrupted: __( 'You stopped' ), error: __( 'Failed' ) }[ status ]
		: sprintf(
				{
					/* translators: %s: elapsed time, e.g. "12s" or "1m 5s". */
					success: __( 'Worked for %s' ),
					/* translators: %s: elapsed time, e.g. "12s" or "1m 5s". */
					interrupted: __( 'You stopped after %s' ),
					/* translators: %s: elapsed time, e.g. "12s" or "1m 5s". */
					error: __( 'Failed after %s' ),
				}[ status ],
				duration
		  );
	const heading = (
		<TraceLine
			className={ styles.activityHeading }
			status={ status === 'error' ? 'error' : undefined }
		>
			<TraceTitle
				className={ clsx(
					result && styles.resultLabel,
					running && ! waitingOnUser && 'studio-shimmer'
				) }
			>
				{ status === 'success' && result
					? result.label
					: working && hasProgress
					? progressMessage
					: label }
			</TraceTitle>
		</TraceLine>
	);
	return (
		<Trace className={ styles.activity } data-turn-activity>
			{ hasDetails ? (
				<TraceTrigger
					aria-expanded={ expanded }
					aria-controls={ controls }
					onClick={ () => setDisclosure( { running, waiting, open: ! expanded } ) }
				>
					{ heading }
				</TraceTrigger>
			) : showHeading ? (
				heading
			) : null }
			{ sections.map( ( section, index ) => {
				const item = section.items[ 0 ];
				const previous = visibleItems[ visibleItems.indexOf( item ) - 1 ];
				const content = renderItems && (
					<div className={ itemsClassName } data-persistent={ section.persistent || undefined }>
						{ index === 0 && result?.details }
						{ renderItems( section.items, lastMessageKey, visibleItems ) }
					</div>
				);
				return section.persistent ? (
					<div
						key={ section.key }
						className={ styles.activityContent }
						data-first={ ( ! showHeading && index === 0 ) || undefined }
						data-joined-above={ canJoinBubbles( previous, item ) || undefined }
					>
						{ content }
					</div>
				) : (
					<CollapsiblePanel
						key={ section.key }
						className={ styles.activityPanel }
						open={ expanded }
						id={ `${ panelId }-${ section.key }` }
					>
						<TraceDetails className={ styles.activityDetails }>{ content }</TraceDetails>
					</CollapsiblePanel>
				);
			} ) }
		</Trace>
	);
} );
