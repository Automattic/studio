import { paintBoard, type BrandBoard } from './board';
import { nameDevices } from './devices';
import { designDocument, tokensAt } from './document';
import { withPaintedGutter } from './gutter';
import { settleTokens } from './tokens';
import type { BrandTokens, FontManifest } from '../tokens';
import type { Capabilities } from '../types';
import type { Concept } from './concepts';

export { writeConcepts, openingWords, type Concept, type OpeningWords } from './concepts';
export { paintOpening } from './opening';
export { drawOption } from './option';

const DESKTOP = 1280;

/** An idea's brand before its opening is painted: its values, and its board. */
export interface PaintedBrand extends BrandBoard {
	tokens: BrandTokens;
	fonts: FontManifest;
}

export interface Brand {
	tokens: BrandTokens;
	fonts: FontManifest;
	/** Its design document in the paintings' pixels, for whoever paints or writes from them. */
	designMd: string;
	/** The same document in a desktop page's pixels, for the site. */
	siteDesignMd: string;
}

/** The brand an idea starts, painted as its board. */
export async function paintBrand(
	caps: Capabilities,
	{
		concept,
		siteName,
		brief,
		designMd,
	}: {
		concept: Concept;
		siteName: string;
		brief: string;
		/** The site's own design document, when its look stays. */
		designMd?: string;
	}
): Promise< PaintedBrand > {
	const { tokens, fonts } = await settleTokens( caps, concept, brief, designMd );
	const board = await paintBoard( caps, {
		tokens,
		fonts,
		designMd: designMd ?? designDocument( { name: siteName, tokens } ),
		siteName,
		brief,
		direction: concept.direction,
	} );
	return { tokens, fonts, ...board };
}

/** The picked brand written down, with what its paintings settled: its margins and its devices. */
export async function settleBrand(
	caps: Capabilities,
	picked: {
		tokens: BrandTokens;
		fonts: FontManifest;
		opening: Uint8Array;
		devices?: Uint8Array;
		siteName: string;
		designMd?: string;
	}
): Promise< Brand > {
	const tokens = { ...( await withPaintedGutter( picked.tokens, picked.opening ) ) };
	if ( picked.devices ) {
		try {
			tokens.devices = await nameDevices( caps, picked.devices, tokens );
		} catch {
			// The document then describes them as the brand's motifs.
			caps.signal?.throwIfAborted();
		}
	}
	const document = ( of: BrandTokens ) =>
		picked.designMd ?? designDocument( { name: picked.siteName, tokens: of } );
	return {
		tokens,
		fonts: picked.fonts,
		designMd: document( tokens ),
		siteDesignMd: document( tokensAt( tokens, DESKTOP ) ),
	};
}
