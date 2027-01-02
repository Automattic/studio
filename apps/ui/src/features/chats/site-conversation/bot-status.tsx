import { Button, VisuallyHidden } from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Activity, CircleHelp, Clock, Unplug } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './style.module.css';
import type { SiteBotWait, SiteBotWaitAction, SiteConversationStatus } from '@studio/providers';

function statusGroups( status: SiteConversationStatus ) {
	const seen = new Set< string >();
	const take = ( ids: string[] = [] ) =>
		ids.filter( ( id ) => {
			if ( seen.has( id ) ) return false;
			seen.add( id );
			return true;
		} );
	return {
		needsYou: take( status.needsYouAgents ),
		working: take( [
			...( status.activeAgents ?? [] ),
			...( status.activity?.map( ( item ) => item.agent ) ?? [] ),
		] ),
		waiting: take( status.waitingAgents?.map( ( { agent } ) => agent ) ),
		offline: take( status.offlineAgents ),
	};
}

const statusIcons = { needsYou: CircleHelp, working: Activity, waiting: Clock, offline: Unplug };

export function BotStatusIcon( { status }: { status: SiteConversationStatus } ) {
	const groups = statusGroups( status );
	const state = ( Object.keys( groups ) as ( keyof typeof groups )[] ).find(
		( key ) => groups[ key ].length
	);
	if ( ! state ) return null;
	const Icon = statusIcons[ state ];
	const label = {
		needsYou: __( 'A bot needs you' ),
		working: __( 'A bot is working' ),
		waiting: __( 'A bot is waiting' ),
		offline: __( 'A bot is offline' ),
	}[ state ];
	return (
		<Icon data-icon="inline-end" role="img" aria-label={ label }>
			<title>{ label }</title>
		</Icon>
	);
}

export function workingBotsLabel( names: string[], list: Intl.ListFormat ) {
	return sprintf(
		/* translators: %s: bot names. */
		_n( '%s is working', '%s are working', names.length ),
		list.format( names )
	);
}

export function formatWakeTime( wakeAt: string, locale: string, now = new Date() ) {
	const date = new Date( wakeAt );
	const day = new Intl.DateTimeFormat( locale, { dateStyle: 'short' } );
	return new Intl.DateTimeFormat( locale, {
		timeStyle: 'short',
		...( day.format( date ) !== day.format( now ) && { dateStyle: 'medium' } ),
	} ).format( date );
}

type RequestWait = (
	wait: SiteBotWait,
	action: SiteBotWaitAction,
	requestId: string
) => Promise< 'accepted' | 'gone' >;

// How long a request can go without changing the wait before it can be sent again.
const RETRY_MS = 30_000;

function WaitActions( {
	wait,
	name,
	request,
	onLeave,
}: {
	wait: SiteBotWait;
	name: string;
	request: RequestWait;
	// Takes the focus when it was in here and the wait is over.
	onLeave?: () => void;
} ) {
	const root = useRef< HTMLSpanElement >( null );
	const message = useRef< HTMLSpanElement >( null );
	const ids = useRef< Partial< Record< SiteBotWaitAction, string > > >( {} );
	const locked = useRef( false );
	const leave = useRef( onLeave );
	const [ pending, setPending ] = useState< SiteBotWaitAction >();
	const [ accepted, setAccepted ] = useState< SiteBotWaitAction >();
	const [ failed, setFailed ] = useState( false );
	const [ gone, setGone ] = useState( false );
	useLayoutEffect( () => {
		leave.current = onLeave;
	} );
	useLayoutEffect( () => {
		const node = root.current;
		return () => {
			if ( node?.contains( document.activeElement ) ) queueMicrotask( () => leave.current?.() );
		};
	}, [] );
	useEffect( () => {
		if ( ! accepted ) return;
		const timer = setTimeout( () => {
			ids.current = {};
			setAccepted( undefined );
		}, RETRY_MS );
		return () => clearTimeout( timer );
	}, [ accepted ] );
	const act = async ( action: SiteBotWaitAction, button: HTMLElement ) => {
		if ( locked.current ) return;
		locked.current = true;
		const focused = root.current?.contains( document.activeElement );
		// A disabled or removed button drops the focus. Leave it alone if the person moved on.
		const focus = ( move: () => void ) =>
			requestAnimationFrame( () => {
				if ( focused && document.activeElement === document.body ) move();
			} );
		setFailed( false );
		setPending( action );
		try {
			const result = await request(
				wait,
				action,
				( ids.current[ action ] ??= crypto.randomUUID() )
			);
			if ( result === 'accepted' ) {
				setAccepted( action );
				focus( () => message.current?.focus() );
			} else {
				setGone( true );
				focus( () => leave.current?.() );
			}
		} catch {
			setFailed( true );
			focus( () => button.focus() );
		} finally {
			locked.current = false;
			setPending( undefined );
		}
	};
	if ( gone ) return null;
	return (
		<span ref={ root } className={ styles.waitActions } role="group" aria-label={ name }>
			<span ref={ message } role="status" tabIndex={ -1 } className={ styles.waitMessage }>
				{ failed
					? __( 'Couldn’t send the request' )
					: accepted === 'cancel'
					? __( 'Cancel requested' )
					: accepted
					? __( 'Check requested' )
					: null }
			</span>
			{ accepted !== 'cancel' && (
				<span data-control-size="compact" className={ styles.waitButtons }>
					{ ! accepted && (
						<Button
							variant="muted"
							loading={ pending === 'wake_now' }
							disabled={ !! pending }
							onClick={ ( event ) => void act( 'wake_now', event.currentTarget ) }
						>
							{ __( 'Check now' ) }
						</Button>
					) }
					<Button
						variant="muted"
						loading={ pending === 'cancel' }
						disabled={ !! pending }
						onClick={ ( event ) => void act( 'cancel', event.currentTarget ) }
					>
						{ __( 'Cancel' ) }
					</Button>
				</span>
			) }
		</span>
	);
}

export function BotStatusLine( {
	status,
	name,
	locale,
	sending,
	requestWait,
	canChat,
	workingShown,
	onLeave,
}: {
	status: SiteConversationStatus;
	name: ( id: string ) => string;
	locale: string;
	sending?: boolean;
	requestWait?: RequestWait;
	canChat?: ( agent: string ) => boolean;
	// The chat already says who is working, so only add what they are doing.
	workingShown?: boolean;
	onLeave?: () => void;
} ) {
	const { needsYou, working, waiting, offline } = statusGroups( status );
	const list = new Intl.ListFormat( locale );
	const names = ( ids: string[] ) => list.format( ids.map( name ) );
	const entries: {
		key: string;
		text: string;
		icon: typeof Activity;
		announcement?: string;
		wait?: SiteBotWait;
	}[] = [];
	if ( needsYou.length )
		entries.push( {
			key: 'needs',
			icon: statusIcons.needsYou,
			text: sprintf(
				/* translators: %s: bot names. */
				_n( '%s needs you', '%s need you', needsYou.length ),
				names( needsYou )
			),
		} );
	const workingText = working.length
		? workingBotsLabel( working.map( name ), list )
		: sending && ! ( needsYou.length || waiting.length || offline.length )
		? __( 'Working' )
		: '';
	if ( workingText ) {
		const next = working.length
			? status.nextAgents?.filter(
					( id ) =>
						! needsYou.includes( id ) &&
						! working.includes( id ) &&
						! waiting.includes( id ) &&
						! offline.includes( id )
			  ) ?? []
			: [];
		const nextText = next.length
			? sprintf(
					/* translators: %s: bot names. */
					_n( '%s is next', '%s are next', next.length ),
					names( next )
			  )
			: '';
		const activity = working.flatMap( ( id ) => {
			const item = status.activity?.find( ( { agent } ) => agent === id );
			if ( ! item ) return [];
			return working.length === 1
				? [ item.label ]
				: [
						sprintf(
							/* translators: 1: bot name. 2: what the bot is doing. */
							__( '%1$s: %2$s' ),
							name( id ),
							item.label
						),
				  ];
		} );
		const text = [ workingShown ? '' : workingText, ...activity, nextText ]
			.filter( Boolean )
			.join( ' · ' );
		if ( text )
			entries.push( {
				key: 'working',
				icon: statusIcons.working,
				text,
				announcement: workingShown ? nextText : workingText,
			} );
	}
	for ( const agent of waiting ) {
		const wait = status.waitingAgents!.find( ( row ) => row.agent === agent )!;
		const text = sprintf(
			/* translators: 1: bot name. 2: local date and time, or just time if today. */
			__( '%1$s will check back at %2$s' ),
			name( agent ),
			formatWakeTime( wait.wake_at, locale )
		);
		entries.push( {
			key: `wait:${ agent }`,
			icon: statusIcons.waiting,
			text: wait.reason ? `${ text } · ${ wait.reason }` : text,
			announcement: text,
			wait,
		} );
	}
	if ( offline.length )
		entries.push( {
			key: 'offline',
			icon: statusIcons.offline,
			text: sprintf(
				/* translators: %s: bot names. */
				_n(
					'%s is offline. Messages are saved.',
					'%s are offline. Messages are saved.',
					offline.length
				),
				names( offline )
			),
		} );
	const announcement = entries
		.map( ( { text, announcement } ) => announcement ?? text )
		.filter( Boolean )
		.join( ' · ' );
	return (
		<>
			<VisuallyHidden role="status">
				{ announcement &&
					sprintf(
						/* translators: %s: current bot status in the chat. */
						__( 'Bot status: %s' ),
						announcement
					) }
			</VisuallyHidden>
			{ entries.length > 0 && (
				<div className={ styles.botStatus } role="group" aria-label={ __( 'Bot status' ) }>
					{ entries.map( ( { key, text, icon: Icon, wait } ) => (
						<div className={ styles.botStatusEntry } key={ key }>
							<Icon aria-hidden="true" />
							<div className={ styles.botStatusBody }>
								<span className={ styles.botStatusText }>{ text }</span>
								{ wait && requestWait && canChat?.( wait.agent ) && (
									<WaitActions
										key={ wait.wait_id }
										wait={ wait }
										name={ name( wait.agent ) }
										request={ requestWait }
										onLeave={ onLeave }
									/>
								) }
							</div>
						</div>
					) ) }
				</div>
			) }
		</>
	);
}
