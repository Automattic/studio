export { fromBase64, toBase64 } from '@studio/images';

// As UTF-8, keeping a byte order mark, as a Node Buffer's `toString` does.
export function toText( bytes: Uint8Array ): string {
	return new TextDecoder( 'utf-8', { ignoreBOM: true } ).decode( bytes );
}
