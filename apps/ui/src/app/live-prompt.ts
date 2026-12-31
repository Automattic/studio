import { __ } from '@wordpress/i18n';
import { fetchLiveSite } from '@/data/queries/use-live-sites';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { siteChatDraftKey } from '@/data/queries/use-site-chat-draft';
import { pendingPreviewChat, type SitePrompt } from '@/features/chats';
import type { Connector } from '@/data/core';
import type { QueryClient } from '@tanstack/react-query';

const sourceOrigin = 'https://wordpress.com';
const storageKey = 'studio-live:pending-build';

export interface PreviewRequest extends SitePrompt {
	name?: string;
	approval: 'required' | 'resumed';
	signInError?: 'canceled' | 'failed';
}

// WordPress.com theme links still use /new. Resolve them before the sign-in check.
export function redirectLegacyNewSiteLink() {
	if ( location.pathname === '/new' || location.pathname === '/new/' ) {
		history.replaceState( history.state, '', '/' + location.search + location.hash );
	}
}

// Only the opening WordPress.com tab can supply a site name for this exact prompt.
function requestSiteName( prompt: string ): Promise< string | undefined > {
	const opener: Window | null = window.opener;
	if ( ! opener ) {
		return Promise.resolve( undefined );
	}
	window.opener = null;
	return new Promise( ( resolve ) => {
		const finish = ( name?: string ) => {
			window.clearTimeout( timeout );
			window.removeEventListener( 'message', receive );
			resolve( name );
		};
		const receive = ( event: MessageEvent ) => {
			if (
				event.origin !== sourceOrigin ||
				event.source !== opener ||
				event.data?.type !== 'wp-studio:build' ||
				event.data.prompt !== prompt
			) {
				return;
			}
			const name = event.data.name;
			if (
				typeof name === 'string' &&
				name.trim() &&
				name.length <= 255 &&
				! /\p{Cc}/u.test( name )
			) {
				finish( name.trim() );
			}
		};
		const timeout = window.setTimeout( () => finish(), 2000 );
		window.addEventListener( 'message', receive );
		opener.postMessage( 'wp-studio:ready', sourceOrigin );
	} );
}

// Duplicating a tab copies its sessionStorage. Only the ID and expiry are shared.
async function claimApproval( id: string, expires: number ) {
	const key = storageKey + ':used';
	return navigator.locks.request( key, () => {
		const now = Date.now();
		const used: Record< string, number > = JSON.parse( localStorage.getItem( key ) ?? '{}' );
		if ( expires <= now || used[ id ] ) return false;
		for ( const [ previous, expiry ] of Object.entries( used ) ) {
			if ( expiry <= now ) delete used[ previous ];
		}
		used[ id ] = expires;
		localStorage.setItem( key, JSON.stringify( used ) );
		return true;
	} );
}

export async function readPreviewRequest(): Promise< PreviewRequest | undefined > {
	if ( location.pathname !== '/' || window.top !== window.self ) {
		return;
	}
	const params = new URLSearchParams( location.search );
	const resume = params.get( 'resume' );
	// Back from WordPress.com returns to the original history entry, without a callback.
	const backId = history.state?.studioPendingBuild;
	if ( resume !== null || backId ) {
		const saved = sessionStorage.getItem( storageKey );
		const request = saved && JSON.parse( saved );
		if ( request && request.id === ( resume ?? backId ) ) {
			sessionStorage.removeItem( storageKey );
			if ( request.expires > Date.now() ) {
				const { name, prompt, attachments, model, thinking, expires } = request;
				if ( ! navigator.locks || ( await claimApproval( request.id, expires ) ) ) {
					const draft = { name, prompt, attachments, model, thinking };
					if ( resume === null || params.get( 'error' ) === 'access_denied' ) {
						return { ...draft, approval: 'required', signInError: 'canceled' };
					}
					if ( params.has( 'error' ) ) {
						return { ...draft, approval: 'required', signInError: 'failed' };
					}
					return { ...draft, approval: navigator.locks ? 'resumed' : 'required' };
				}
			}
		}
		if ( resume === null ) return;
		throw new Error(
			__( 'This sign-in link expired or was already used. Enter your prompt again.' )
		);
	}
	const prompts = params.getAll( 'prompt' );
	if ( ! prompts.length ) return;
	const prompt = prompts[ 0 ]?.trim();
	if ( prompts.length !== 1 || ! prompt || prompt.length > 4000 || prompt.includes( '\0' ) ) {
		throw new Error( __( 'Open a link with a single prompt of up to 4,000 characters.' ) );
	}
	const name = await requestSiteName( prompt );
	return { prompt, name, approval: 'required' };
}

// Keep prompt text out of the sign-in redirect, and consume the approval only once.
export function rememberPreviewRequest( request: PreviewRequest ) {
	const id = crypto.randomUUID();
	sessionStorage.setItem(
		storageKey,
		JSON.stringify( {
			id,
			name: request.name,
			prompt: request.prompt,
			attachments: request.attachments,
			model: request.model,
			thinking: request.thinking,
			expires: Date.now() + 15 * 60 * 1000,
		} )
	);
	history.replaceState( { ...history.state, studioPendingBuild: id }, '' );
	return '/?resume=' + id;
}

export async function createPromptPreview( connector: Connector, request: PreviewRequest ) {
	if ( ! connector.createLiveSite ) {
		throw new Error( __( 'This workspace cannot create preview sites.' ) );
	}
	// Drop one-time links without leaving the composer on /sites during a retry.
	if ( location.pathname === '/' && location.search ) {
		history.replaceState( null, '', '/' );
	}
	return connector.createLiveSite( request.name || __( 'My new site' ) );
}

export async function openPreviewChat(
	connector: Connector,
	queryClient: QueryClient,
	siteId: string,
	draft: SitePrompt
) {
	// The route would redirect home if the account list hasn't caught up yet.
	await queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );
	const site = await fetchLiveSite( queryClient, connector, siteId );
	if ( ! site || site.liveRemote?.site.preview?.expired || site.liveIssue ) {
		return false;
	}
	history.replaceState( null, '', '/sites/' + encodeURIComponent( siteId ) + '/new' );
	if ( draft.model || draft.thinking ) {
		queryClient.setQueryData( siteChatDraftKey( siteId ), {
			model: draft.model,
			thinking: draft.thinking,
		} );
	}
	pendingPreviewChat.set( { siteId, prompt: draft.prompt, attachments: draft.attachments } );
	return true;
}
