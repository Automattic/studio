import { Button, VisuallyHidden } from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Activity, CircleHelp, Clock, Unplug } from 'lucide-react';
import { useRef, useState } from 'react';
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
		working: take( status.activeAgents ),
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

function WaitActions( {
	wait,
	name,
	request,
}: {
	wait: SiteBotWait;
	name: string;
	request: RequestWait;
} ) {
	const ids = useRef< Partial< Record< SiteBotWaitAction, string > > >( {} );
	const locked = useRef( false );
	const [ pending, setPending ] = useState< SiteBotWaitAction >();
	const [ accepted, setAccepted ] = useState< SiteBotWaitAction >();
	const [ failed, setFailed ] = useState( false );
	const [ gone, setGone ] = useState( false );
	const act = async ( action: SiteBotWaitAction ) => {
		if ( locked.current ) return;
		locked.current = true;
		setFailed( false );
		setPending( action );
		try {
			const result = await request(
				wait,
				action,
				( ids.current[ action ] ??= crypto.randomUUID() )
			);
			if ( result === 'accepted' ) setAccepted( action );
			else setGone( true );
		} catch {
			setFailed( true );
			locked.current = false;
		} finally {
			setPending( undefined );
		}
	};
	if ( gone ) return null;
	return (
		<span className={ styles.waitActions } role="group" aria-label={ name }>
			{ ! accepted && (
				<span data-control-size="compact" className={ styles.waitButtons }>
					<Button
						variant="muted"
						loading={ pending === 'wake_now' }
						disabled={ !! pending }
						onClick={ () => void act( 'wake_now' ) }
					>
						{ __( 'Check now' ) }
					</Button>
					<Button
						variant="muted"
						loading={ pending === 'cancel' }
						disabled={ !! pending }
						onClick={ () => void act( 'cancel' ) }
					>
						{ __( 'Cancel' ) }
					</Button>
				</span>
			) }
			<span role="status">
				{ failed
					? __( 'Couldn’t send the request. Try again.' )
					: accepted === 'cancel'
					? __( 'Cancel requested' )
					: accepted
					? __( 'Check requested' )
					: null }
			</span>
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
}: {
	status: SiteConversationStatus;
	name: ( id: string ) => string;
	locale: string;
	sending?: boolean;
	requestWait?: RequestWait;
	canChat?: ( agent: string ) => boolean;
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
		? sprintf(
				/* translators: %s: bot names. */
				_n( '%s is working', '%s are working', working.length ),
				names( working )
		  )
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
		entries.push( {
			key: 'working',
			icon: statusIcons.working,
			text: [ workingText, ...activity, nextText ].filter( Boolean ).join( ' · ' ),
			announcement: workingText,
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
					'%s is offline. Your message is saved.',
					'%s are offline. Your message is saved.',
					offline.length
				),
				names( offline )
			),
		} );
	const announcement = entries
		.map( ( { text, announcement } ) => announcement ?? text )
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
							<span className={ styles.botStatusText }>{ text }</span>
							{ wait && requestWait && canChat?.( wait.agent ) && (
								<WaitActions
									key={ wait.wait_id }
									wait={ wait }
									name={ name( wait.agent ) }
									request={ requestWait }
								/>
							) }
						</div>
					) ) }
				</div>
			) }
		</>
	);
}
