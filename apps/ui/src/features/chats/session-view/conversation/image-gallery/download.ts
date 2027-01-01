import { decodeImageBytes } from '@/data/image-bytes';
import { getImageFilename, saveImage } from '@/features/chats/save-image';
import type { GalleryImage } from './preview';

function archiveName( image: GalleryImage, mime: string, used: Set< string > ) {
	const subtype = mime.slice( 'image/'.length ).toLowerCase();
	const extension = subtype === 'jpeg' ? 'jpg' : subtype === 'svg+xml' ? 'svg' : subtype;
	if ( ! /^[a-z0-9]+$/.test( extension ) ) throw new Error( 'Invalid image type' );
	const original =
		image.name ||
		getImageFilename(
			'',
			image.image ?? ( image.src?.startsWith( 'http' ) ? image.src.split( '?' )[ 0 ] : null )
		);
	const stem =
		original
			.split( /[\\/]/ )
			.pop()
			?.normalize()
			.replace( /\.[^.]*$/, '' )
			.replace( /[<>:"|?*\p{Cc}\p{Cf}]/gu, '-' )
			.replace( /^[. ]+|[. ]+$/g, '' )
			.slice( 0, 60 ) || 'image';
	const safe = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test( stem ) ? '_' + stem : stem;
	const ext = extension === 'jpg' && /\.jpeg$/i.test( original ) ? 'jpeg' : extension;
	let name = `${ safe }.${ ext }`;
	for ( let i = 2; used.has( name.toLowerCase() ); i++ ) name = `${ safe }-${ i }.${ ext }`;
	used.add( name.toLowerCase() );
	return name;
}

export async function downloadGallery(
	images: GalleryImage[],
	load: ( path: string ) => Promise< string >
) {
	const files: Record< string, Uint8Array > = {};
	const used = new Set< string >();
	for ( const image of images ) {
		const source = image.src ?? ( image.image && ( await load( image.image ) ) );
		if ( ! source ) throw new Error( 'Missing gallery image' );
		const check = new Image();
		check.src = source;
		await check.decode();
		const header = /^data:(image\/[\w.+-]+);base64,/i.exec( source );
		if ( header ) {
			const bytes = decodeImageBytes( source.slice( header[ 0 ].length ) );
			files[ archiveName( image, header[ 1 ], used ) ] = bytes;
		} else {
			const response = await fetch( source );
			const blob = await response.blob();
			if ( ! response.ok || ! blob.type.startsWith( 'image/' ) )
				throw new Error( 'Image unavailable' );
			files[ archiveName( image, blob.type, used ) ] = new Uint8Array( await blob.arrayBuffer() );
		}
	}
	const { zipSync } = await import( 'fflate' );
	const archive = zipSync( files, { level: 0 } );
	const url = URL.createObjectURL(
		new Blob( [ new Uint8Array( archive ) ], { type: 'application/zip' } )
	);
	saveImage( url, 'images.zip' );
	setTimeout( () => URL.revokeObjectURL( url ), 60000 );
}
