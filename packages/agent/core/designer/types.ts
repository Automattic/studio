import type { CompletionMessage } from '@studio/agent/core/completion';
import type { GenerateImageRequest } from '@studio/providers';

/** One call to a text and vision model: its answer as text. */
type TextModel = ( call: {
	operation: string;
	instructions: string;
	messages: CompletionMessage[];
	signal?: AbortSignal;
} ) => Promise< string >;

/** One painting: its encoded bytes (PNG, JPEG or WebP). */
export type Painter = (
	request: GenerateImageRequest & { operation: string; signal?: AbortSignal }
) => Promise< Uint8Array >;

export interface Drawn {
	width: number;
	/** The screen's height the page was drawn on. */
	screen: number;
	/** The whole page, as a PNG. */
	png: Uint8Array;
	/** The height of the body's first element. */
	height: number;
	/** How far the page scrolls sideways. */
	overflow: number;
	/** What `measure` returned. */
	measured: string[];
}

/** Draws an HTML document in a browser at each width, on a screen of each height. */
export type Renderer = ( request: {
	html: string;
	views: ReadonlyArray< readonly [ number, number ] >;
	/** The whole page rather than the screen. */
	fullPage?: boolean;
	/** A function's source, run in the page after its fonts and pictures load, returning lines to report. */
	measure?: string;
	signal?: AbortSignal;
} ) => Promise< Drawn[] >;

export interface Capabilities {
	text: TextModel;
	paint: Painter;
	render: Renderer;
	progress?: ( message: string ) => void;
	signal?: AbortSignal;
}
