import {
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	isStudioChatImageMimeType,
} from '@studio/agent/protocol/chat-images';
import { decodeImageBytes } from './image-bytes';

const imageExtension = /\.(?:png|jpe?g|gif|webp)$/i;

export function getDroppedImageSource( transfer: DataTransfer ): string | undefined {
	// A dragged image can be inside a link. In that case the URI list can point
	// to the linked page, so prefer the source in the inert HTML fragment.
	const html = transfer.getData( 'text/html' );
	if ( html ) {
		const template = document.createElement( 'template' );
		template.innerHTML = html;
		const src = template.content.querySelector( 'img[src]' )?.getAttribute( 'src' )?.trim();
		if ( src ) return src;
	}

	for ( const line of transfer.getData( 'text/uri-list' ).split( /\r?\n/ ) ) {
		const url = URL.parse( line.trim() );
		if (
			url &&
			( ( ( url.protocol === 'http:' || url.protocol === 'https:' ) &&
				imageExtension.test( url.pathname ) ) ||
				url.href.startsWith( 'data:image/' ) )
		) {
			return url.href;
		}
	}
}

export function readDroppedDataImage( source: string ): Blob | 'too-large' | null {
	const header = /^data:([^;,]+);base64,/i.exec( source );
	const mimeType = header?.[ 1 ].toLowerCase();
	if ( ! header || ! mimeType || ! isStudioChatImageMimeType( mimeType ) ) {
		return null;
	}
	if ( source.length - header[ 0 ].length > Math.ceil( STUDIO_CHAT_MAX_IMAGE_BYTES / 3 ) * 4 ) {
		return 'too-large';
	}
	const bytes = decodeImageBytes( source.slice( header[ 0 ].length ) );
	return new Blob( [ bytes ], { type: mimeType } );
}

export function getDroppedImageName( source: string, mimeType: string ): string {
	const name = /^data:/i.test( source )
		? undefined
		: URL.parse( source )?.pathname.split( '/' ).pop();
	if ( name && imageExtension.test( name ) ) {
		try {
			return decodeURIComponent( name ).replace( /[/\\]/g, '_' );
		} catch {
			return name;
		}
	}
	return `image.${ mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice( 'image/'.length ) }`;
}
