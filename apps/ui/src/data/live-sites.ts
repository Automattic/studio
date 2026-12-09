import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useConnector } from '@/data/core';

// Experimental: WordPress.com sites the user works on live, through the site's own agent. Kept in
// this window's storage so the experiment stays out of the config file and is easy to remove.

export interface LiveSite {
	blogId: number;
	url: string;
	name: string;
}

export interface LiveSiteMessage {
	id: string;
	role: 'user' | 'agent';
	text: string;
	failed?: boolean;
	// Images sent with a user message. Only the count is stored, not the image data.
	imageCount?: number;
}

export interface LiveSiteConversation {
	// Sent with every message; the site agent keeps the conversation's history under it.
	sessionId: string;
	messages: LiveSiteMessage[];
}

interface LiveSitesState {
	sites: LiveSite[];
	conversations: Record< string, LiveSiteConversation >;
}

const STORAGE_KEY = 'studio-live-sites';
const EMPTY: LiveSitesState = { sites: [], conversations: {} };
const listeners = new Set< () => void >();
let cache: LiveSitesState | undefined;

function read(): LiveSitesState {
	if ( cache ) return cache;
	try {
		const stored = window.localStorage.getItem( STORAGE_KEY );
		cache = stored ? { ...EMPTY, ...( JSON.parse( stored ) as Partial< LiveSitesState > ) } : EMPTY;
	} catch {
		cache = EMPTY;
	}
	return cache;
}

function write( update: ( state: LiveSitesState ) => LiveSitesState ) {
	cache = update( read() );
	try {
		window.localStorage.setItem( STORAGE_KEY, JSON.stringify( cache ) );
	} catch {
		// Best-effort; the state still holds for this session.
	}
	listeners.forEach( ( listener ) => listener() );
}

function subscribe( listener: () => void ) {
	listeners.add( listener );
	const onStorage = ( event: StorageEvent ) => {
		if ( event.key !== STORAGE_KEY ) return;
		cache = undefined;
		listener();
	};
	window.addEventListener( 'storage', onStorage );
	return () => {
		listeners.delete( listener );
		window.removeEventListener( 'storage', onStorage );
	};
}

export function useLiveSitesState(): LiveSitesState {
	return useSyncExternalStore( subscribe, read, () => EMPTY );
}

// Whether the signed-in user can work on this WordPress.com site live: the server decides, by
// whether they're an Automattician who manages it and whether it has an agent runtime.
export function useSiteAgentAvailable( blogId: number, enabled = true ): boolean {
	const connector = useConnector();
	const check = connector.isSiteAgentAvailable;
	const { data } = useQuery( {
		queryKey: [ 'site-agent-available', blogId ],
		queryFn: () => ( check ? check( blogId ) : false ),
		enabled: enabled && !! check,
		staleTime: 5 * 60 * 1000,
	} );
	return data === true;
}

export function addLiveSite( site: LiveSite ) {
	write( ( state ) => ( {
		...state,
		sites: [ ...state.sites.filter( ( item ) => item.blogId !== site.blogId ), site ],
	} ) );
}

export function removeLiveSite( blogId: number ) {
	write( ( state ) => {
		const conversations = { ...state.conversations };
		delete conversations[ blogId ];
		return {
			...state,
			sites: state.sites.filter( ( site ) => site.blogId !== blogId ),
			conversations,
		};
	} );
}

function newConversation(): LiveSiteConversation {
	return { sessionId: crypto.randomUUID(), messages: [] };
}

// The site's conversation, started on first use so it has a session id before the first message.
export function getLiveSiteConversation( blogId: number ): LiveSiteConversation {
	const existing = read().conversations[ blogId ];
	if ( existing ) return existing;
	const conversation = newConversation();
	write( ( state ) => ( {
		...state,
		conversations: { ...state.conversations, [ blogId ]: conversation },
	} ) );
	return conversation;
}

export function appendLiveSiteMessages( blogId: number, messages: LiveSiteMessage[] ) {
	const conversation = getLiveSiteConversation( blogId );
	write( ( state ) => ( {
		...state,
		conversations: {
			...state.conversations,
			[ blogId ]: { ...conversation, messages: [ ...conversation.messages, ...messages ] },
		},
	} ) );
}

export function startNewLiveSiteConversation( blogId: number ) {
	write( ( state ) => ( {
		...state,
		conversations: { ...state.conversations, [ blogId ]: newConversation() },
	} ) );
}
