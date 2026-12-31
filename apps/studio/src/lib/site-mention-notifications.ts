import { updateConfig } from '@studio/common/lib/config/store';
import { __, sprintf } from '@wordpress/i18n';
import { BrowserWindow, Notification, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { openDeeplink } from 'src/lib/deeplink';
import { buildStudioActionLink } from 'src/lib/deeplink/studio-action-link';

const MAX_ALERT_IDS = 500;

const message = z.object( {
	conversationId: z.string().min( 1 ),
	messageId: z.string().min( 1 ),
	author: z.object( {
		displayName: z.string().optional(),
		agentSlug: z.string().optional(),
	} ),
	preview: z.string(),
	createdAt: z.iso.datetime(),
	unseen: z.boolean(),
} );
const mention = message.extend( {
	conversationTitle: z.string(),
	channel: z.object( { name: z.string() } ).nullable(),
} );

const batch = z.object( {
	siteId: z.string().min( 1 ),
	account: z.number().nullable(),
	chatHidden: z.boolean(),
	mentions: z.array( mention ).max( 100 ).optional(),
	replies: z.array( message ).optional(),
	threadReplies: z.array( mention ).optional(),
} );

function advanceCursor< T extends z.infer< typeof message > >(
	cursors: Record< string, { at: string; ids: string[] } >,
	key: string,
	items: T[]
): T[] {
	const previous = cursors[ key ];
	const newest = items.reduce( ( at, item ) => ( item.createdAt > at ? item.createdAt : at ), '' );
	if ( previous && newest < previous.at ) return [];
	const ids = new Set( newest === previous?.at ? previous.ids : [] );
	for ( const item of items ) {
		if ( item.createdAt === newest ) ids.add( item.messageId );
	}
	cursors[ key ] = { at: newest, ids: [ ...ids ] };
	return previous
		? items.filter(
				( { createdAt, messageId } ) =>
					createdAt > previous.at ||
					( createdAt === previous.at && ! previous.ids.includes( messageId ) )
		  )
		: [];
}

function focusedConversation( siteId: string ) {
	const window = BrowserWindow.getFocusedWindow();
	if ( ! window ) return;
	try {
		const url = new URL( window.webContents.getURL() );
		const path = url.hash.startsWith( '#/' ) ? url.hash.slice( 1 ).split( '?' )[ 0 ] : url.pathname;
		const match = /^\/sites\/([^/]+)\/conversations\/([^/]+)\/?$/.exec( path );
		if ( match && decodeURIComponent( match[ 1 ] ) === siteId )
			return decodeURIComponent( match[ 2 ] );
	} catch {
		// The renderer may still be loading.
	}
}

export async function notifySiteMentions(
	_event: IpcMainInvokeEvent,
	input: z.input< typeof batch >
) {
	const { siteId, account, chatHidden, mentions, replies, threadReplies } = batch.parse( input );
	const key = JSON.stringify( [ account, siteId ] );
	const fresh = await updateConfig( ( { desktop } ) => {
		const mentionCursors = ( desktop.siteMentionCursors ??= {} );
		const replyCursors = ( desktop.siteReplyCursors ??= {} );
		const alertIds = ( desktop.siteChatAlertIds ??= {} );
		const claimed = new Set( alertIds[ key ] );
		const directId = ( { conversationId, messageId }: z.infer< typeof message > ) =>
			JSON.stringify( [ conversationId, messageId ] );
		// Claim seen and grouped messages too, so they cannot alert on the other feed later.
		const claim = ( item: z.infer< typeof message > ) => {
			const id = directId( item );
			if ( claimed.has( id ) ) return false;
			claimed.add( id );
			return true;
		};
		const newMentions = mentions ? advanceCursor( mentionCursors, key, mentions ) : [];
		const firstReplies = ! replyCursors[ key ];
		const newReplies = replies ? advanceCursor( replyCursors, key, replies ) : [];
		if ( firstReplies ) replies?.forEach( claim );
		const fresh = [
			...newReplies
				.sort( ( a, b ) => b.createdAt.localeCompare( a.createdAt ) )
				.filter( ( item ) => claim( item ) && item.unseen )
				.map( ( item ) => ( { item, chat: '' } ) ),
			...[ ...newMentions, ...( threadReplies ?? [] ) ]
				.filter( ( item ) => claim( item ) && item.unseen )
				.map( ( item ) => ( {
					item,
					chat: item.channel?.name ? `#${ item.channel.name }` : item.conversationTitle,
				} ) ),
		];
		// The cursors skip older messages, so only recent ids can still arrive on the other feed.
		if ( claimed.size ) alertIds[ key ] = [ ...claimed ].slice( -MAX_ALERT_IDS );
		return fresh;
	} );
	if ( ! fresh.length || ! Notification.isSupported() ) return;
	const active = chatHidden ? undefined : focusedConversation( siteId );
	const shown = new Set< string >();
	for ( const { item, chat } of fresh ) {
		const { conversationId, author, preview } = item;
		if ( active === conversationId || shown.has( conversationId ) ) continue;
		shown.add( conversationId );
		const name = author.displayName || author.agentSlug || __( 'Someone' );
		const notification = new Notification( {
			// translators: %1$s is the author and %2$s is the channel or chat name.
			title: chat ? sprintf( __( '%1$s in %2$s' ), name, chat ) : name,
			body: preview,
		} );
		notification.on( 'click', () => {
			openDeeplink(
				buildStudioActionLink( { action: 'open-site-conversation', siteId, conversationId } )
			);
		} );
		notification.show();
	}
}
