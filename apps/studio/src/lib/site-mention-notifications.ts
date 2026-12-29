import { updateConfig } from '@studio/common/lib/config/store';
import { __, sprintf } from '@wordpress/i18n';
import { BrowserWindow, Notification, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { openDeeplink } from 'src/lib/deeplink';
import { buildStudioActionLink } from 'src/lib/deeplink/studio-action-link';

const batch = z.object( {
	siteId: z.string().min( 1 ),
	account: z.number().nullable(),
	chatHidden: z.boolean(),
	mentions: z
		.array(
			z.object( {
				conversationId: z.string().min( 1 ),
				conversationTitle: z.string(),
				channel: z.object( { name: z.string() } ).nullable(),
				messageId: z.string().min( 1 ),
				author: z.object( {
					displayName: z.string().optional(),
					agentSlug: z.string().optional(),
				} ),
				preview: z.string(),
				createdAt: z.iso.datetime(),
				unseen: z.boolean(),
			} )
		)
		.max( 100 ),
} );

function focusedConversation( siteId: string ) {
	const window = BrowserWindow.getFocusedWindow();
	if ( ! window ) return;
	try {
		const url = new URL( window.webContents.getURL() );
		const path = url.protocol === 'file:' ? url.hash.slice( 1 ).split( '?' )[ 0 ] : url.pathname;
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
	const { siteId, account, chatHidden, mentions } = batch.parse( input );
	const key = JSON.stringify( [ account, siteId ] );
	const fresh = await updateConfig( ( { desktop } ) => {
		const cursors = ( desktop.siteMentionCursors ??= {} );
		const previous = cursors[ key ];
		const newest = mentions[ 0 ]?.createdAt ?? '';
		if ( previous && newest < previous.at ) return [];
		const ids = new Set( newest === previous?.at ? previous.ids : [] );
		for ( const mention of mentions ) {
			if ( mention.createdAt === newest ) ids.add( mention.messageId );
		}
		cursors[ key ] = { at: newest, ids: [ ...ids ] };
		// Claim the whole batch, including mentions already seen or grouped into one alert.
		return previous
			? mentions.filter(
					( { createdAt, messageId, unseen } ) =>
						unseen &&
						( createdAt > previous.at ||
							( createdAt === previous.at && ! previous.ids.includes( messageId ) ) )
			  )
			: [];
	} );
	if ( ! fresh.length || ! Notification.isSupported() ) return;
	const active = chatHidden ? undefined : focusedConversation( siteId );
	const shown = new Set< string >();
	for ( const mention of fresh ) {
		const { conversationId, channel, author, preview, conversationTitle } = mention;
		if ( active === conversationId || shown.has( conversationId ) ) continue;
		shown.add( conversationId );
		const name = author.displayName || author.agentSlug || __( 'Someone' );
		const chat = channel?.name ? `#${ channel.name }` : conversationTitle;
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
