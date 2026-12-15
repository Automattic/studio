import { __, sprintf } from '@wordpress/i18n';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { pendingPreviewChat } from '@/features/chats';
import type { Connector } from '@/data/core';
import type { QueryClient } from '@tanstack/react-query';

const sourceOrigin = 'https://wordpress.com';
const storageKey = 'studio-live:pending-build';

interface PreviewRequest {
	prompt: string;
	name?: string;
	approved: boolean;
}

// The URL is shareable. Only the WordPress.com tab that opened this window can authorize
// its exact prompt without a second click.
function requestApproval( prompt: string ): Promise< string | undefined > {
	const opener: Window | null = window.opener;
	if ( ! opener ) return Promise.resolve( undefined );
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
			)
				return;
			const name = event.data.name;
			if (
				typeof name === 'string' &&
				name.trim() &&
				name.length <= 255 &&
				! /\p{Cc}/u.test( name )
			)
				finish( name.trim() );
		};
		const timeout = window.setTimeout( () => finish(), 2000 );
		window.addEventListener( 'message', receive );
		opener.postMessage( 'wp-studio:ready', sourceOrigin );
	} );
}

export async function readPreviewRequest(): Promise< PreviewRequest | undefined > {
	if ( location.pathname !== '/new' || window.top !== window.self ) return;
	const params = new URLSearchParams( location.search );
	const resume = params.get( 'resume' );
	if ( resume ) {
		const saved = sessionStorage.getItem( storageKey );
		sessionStorage.removeItem( storageKey );
		if ( saved ) {
			const request = JSON.parse( saved );
			if ( request.id === resume && request.expires > Date.now() )
				return { name: request.name, prompt: request.prompt, approved: true };
		}
	}
	const prompts = params.getAll( 'prompt' );
	const prompt = prompts[ 0 ]?.trim();
	if ( prompts.length !== 1 || ! prompt || prompt.length > 4000 || prompt.includes( '\0' ) )
		throw new Error( __( 'Open a link with a single prompt of up to 4,000 characters.' ) );
	const name = await requestApproval( prompt );
	return { prompt, name, approved: !! name };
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
			expires: Date.now() + 15 * 60 * 1000,
		} )
	);
	history.replaceState( null, '', '/new?resume=' + id );
}

// Only the theme sheet's explicit activation request opts in. Other prompts may
// mention a theme URL for comparison or inspiration.
export function previewTheme( prompt: string ) {
	const match =
		/^Activate the ([^\r\n]{1,255}) theme \(https:\/\/wordpress\.com\/(?:[a-z]{2,3}(?:-[a-z]+)?\/)?theme\/([a-z0-9][a-z0-9-]{0,99})\/?\) on this new site\. Then ask me what the site is for before customizing its content\.$/.exec(
			prompt
		);
	return match ? { name: match[ 1 ], slug: match[ 2 ] } : undefined;
}

export async function createPromptPreview(
	connector: Connector,
	queryClient: QueryClient,
	request: PreviewRequest,
	showStatus?: ( status: string ) => void
) {
	if ( ! connector.createLiveSite )
		throw new Error( __( 'This workspace cannot create preview sites.' ) );
	// A reload while provisioning must never create another preview.
	history.replaceState( null, '', '/' );
	const theme = previewTheme( request.prompt );
	const name = request.name || theme?.name || __( 'My new site' );
	const siteId = theme
		? await connector.createLiveSite( name, undefined, {
				slug: theme.slug,
				onActivate: () => showStatus?.( sprintf( __( 'Activating %s' ), theme.name ) ),
		  } )
		: await connector.createLiveSite( name );
	await queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );
	const prompt = theme
		? sprintf(
				__(
					'The %s theme is already active on this new site. Ask me what the site is for before customizing its content.'
				),
				theme.name
		  )
		: request.prompt;
	pendingPreviewChat.set( { siteId, prompt } );
	history.replaceState( null, '', '/sites/' + encodeURIComponent( siteId ) + '/new' );
}
