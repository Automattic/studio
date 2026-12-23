/** A picture handed to a painter, with what it is in words for a painter that can't be shown one. */
export interface ImageReference {
	name: string;
	bytes: Uint8Array;
	mediaType: string;
	description: string;
}

export type TextContent =
	| { type: 'text'; text: string }
	| { type: 'image'; bytes: Uint8Array; mediaType: string };

export interface TextMessage {
	role: 'user' | 'assistant';
	content: string | TextContent[];
}

/** One call to a text and vision model: its answer as text. */
type TextModel = ( call: {
	operation: string;
	instructions: string;
	messages: TextMessage[];
	maxTokens?: number;
	signal?: AbortSignal;
} ) => Promise< string >;

/** One painting: its encoded bytes (PNG, JPEG or WebP). */
export type Painter = ( request: {
	operation: string;
	prompt: string;
	/** `<width>x<height>`. */
	size: string;
	quality: 'low' | 'medium' | 'high';
	references?: ImageReference[];
	/** Fails when the painter can only be told what the references show. */
	mustSeeReferences?: boolean;
	signal?: AbortSignal;
} ) => Promise< Uint8Array >;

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
