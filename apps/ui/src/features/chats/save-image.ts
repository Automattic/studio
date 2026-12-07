// Marks an image the native context menu can offer to save. The value is the
// filename to save it under; the image's `src` must be a data URL.
export const SAVE_IMAGE_ATTRIBUTE = 'data-save-image';

const EXTENSIONS: Record< string, string > = { jpeg: 'jpg', 'svg+xml': 'svg' };

export function getImageFilename( src: string, path?: string | null ): string {
	const name = path?.split( /[\\/]/ ).pop();
	if ( name ) {
		return name;
	}
	const subtype = /^data:image\/([\w.+-]+)/.exec( src )?.[ 1 ] ?? 'png';
	return `image.${ EXTENSIONS[ subtype ] ?? subtype }`;
}

// A data URL saves without a round trip to the host: the browser builds put it
// in Downloads, and Electron shows the system Save dialog.
export function saveImage( src: string, filename: string ) {
	const anchor = document.createElement( 'a' );
	anchor.href = src;
	anchor.download = filename;
	anchor.click();
}
