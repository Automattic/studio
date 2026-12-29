/**
 * Text in block markup that stands in for a photo: a box whose words say a
 * photo goes there. The block the editor fills with a photo is core/image:
 * without one it shows the editor's upload placeholder, and with one its
 * toolbar's Replace swaps it (wp-includes/blocks/image/block.json). Text in
 * a box is deleted, and an Image block inserted, to add the photo (eval63
 * page-in-native-blocks, both arms).
 */

const IMAGE_BLOCK = /<!--\s+wp:image\b[\s\S]*?<!--\s+\/wp:image\s+-->/g;
const TEXT = /<(p|h[1-6]|figcaption|span|div)\b[^>]*>([^<]+)</g;
const PLACEHOLDER =
	/\b(photo|image|picture|headshot|portrait)s?\b[^.]{0,40}\bplaceholder\b|\bplaceholder\b[^.]{0,40}\b(photo|image|picture|headshot|portrait)s?\b/i;

/** The note on text in `markup` that stands in for a photo, if any. */
export function imagePlaceholderNotes( markup: string ): string[] {
	const texts = new Set(
		[ ...markup.replace( IMAGE_BLOCK, '' ).matchAll( TEXT ) ]
			.map( ( match ) => match[ 2 ].replace( /\s+/g, ' ' ).trim() )
			.filter( ( text ) => PLACEHOLDER.test( text ) )
	);
	if ( ! texts.size ) {
		return [];
	}
	return [
		`Text stands in for a photo: ${ [ ...texts ]
			.map( ( text ) => `"${ text }"` )
			.join(
				', '
			) }. The block the editor fills with a photo is core/image: with no image it shows the editor's upload placeholder, and with one its toolbar's Replace swaps it (wp-includes/blocks/image/block.json), where text in a box is deleted and an Image block inserted. Make each an Image block: a generated or stock image when one fits, or one with no image for the user to fill.`,
	];
}
