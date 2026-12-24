import type { BrandTokens, FontManifest } from '../tokens';
import postcss from 'postcss';
import * as pixels from '../pixels';
import { fontsHref } from '../fonts';
import type { Capabilities, Drawn, TextContent, TextMessage } from '../types';
import { wordsRunTogether } from './measure';
import type { LivePosts } from '../sections';
import { offScale, sizeProperties } from './scale';
import {
	PLATE_PROMPT,
	reviewPrompt,
	scaleNote,
	sectionBrief,
	sharedStylesPrompt,
	WRITER_INSTRUCTIONS,
} from './prompts';

const DESKTOP = 1280;
const VIEWS: ReadonlyArray< readonly [ number, number ] > = [
	[ 390, 844 ],
	[ 540, 900 ],
	[ 768, 1024 ],
	[ DESKTOP, 800 ],
	[ 1920, 1080 ],
];
const ROUNDS = 3;
const AT_ONCE = 4;
const SEEN_EDGE = 2576;
const SEEN_PIXELS = 3_700_000;

export interface PartToWrite {
	/** Its id on the page: its markup carries it as `s-<id>`, and its pictures' names start with it. */
	id: string;
	name: string;
	/** Its painting, a PNG at the canvas width. */
	painting: Uint8Array;
	/** Its words, listed. */
	words: string;
	/** Its items are these posts of the site. */
	posts?: LivePosts | undefined;
	opening: boolean;
	footer: boolean;
}

interface WrittenPart {
	id: string;
	html: string;
}

export interface WrittenPage {
	parts: WrittenPart[];
	/** The brand's custom properties, the shared stylesheet and every part's rules. */
	css: string;
	assets: Array< { name: string; bytes: Uint8Array; mediaType: string } >;
	left: string[];
}

interface DraftPart {
	html: string;
	css: string;
	assets: WrittenPage[ 'assets' ];
	collisions: string[];
}

/** What is written of a page so far, for a call that carries on after one that failed. */
export interface PageDraft {
	pageCss?: string;
	parts: Record< string, DraftPart >;
}

type Crop = {
	file: string;
	from: 'plate' | 'painting';
	x: number;
	y: number;
	width: number;
	height: number;
};
type Take = { crops: Crop[]; html: string; css: string };
type Asset = WrittenPage[ 'assets' ][ number ];

/** The brand's colours as the custom properties the page is written on, each named as the token check names it. */
function brandProperties( tokens: BrandTokens ): string {
	const named = new Map< string, string >();
	for ( const entry of tokens.color.palette ) {
		named.set( `--color-${ entry.slug }`, entry.hex.toLowerCase() );
	}
	for ( const [ role, hex ] of [
		[ 'background', tokens.color.background ],
		[ 'foreground', tokens.color.foreground ],
		[ 'primary', tokens.color.primary ],
		[ 'primary-foreground', tokens.color.primaryForeground ],
	] as const ) {
		if ( ! [ ...named.values() ].includes( hex.toLowerCase() ) ) {
			named.set( `--color-${ role }`, hex.toLowerCase() );
		}
	}
	return `:root{${ [ ...named ]
		.map( ( [ name, value ] ) => `${ name }:${ value }` )
		.join( ';' ) }}`;
}

const long = ( hex: string ) =>
	hex.length === 4
		? `#${ [ ...hex.slice( 1 ) ].map( ( digit ) => digit + digit ).join( '' ) }`
		: hex;
const rgb = ( hex: string ) =>
	[ 1, 3, 5 ].map( ( at ) => Number.parseInt( long( hex ).slice( at, at + 2 ), 16 ) );

/**
 * A stylesheet with every colour written as hex set as the brand's own: one of its colours written
 * out is set as its custom property, and one that is none of them as the brand's colour nearest it.
 */
function inPalette( css: string, tokens: BrandTokens ): { css: string; moved: string[] } {
	const properties = [
		...brandProperties( tokens ).matchAll( /(--color-[a-z0-9-]+):(#[0-9a-f]{3,6})/gu ),
	].map( ( match ) => ( { name: match[ 1 ], hex: match[ 2 ], rgb: rgb( match[ 2 ] ) } ) );
	const moved = new Set< string >();
	const recoloured = ( written: string ) => {
		const hex = long( written.toLowerCase() );
		const own = properties.find( ( property ) => property.hex === hex );
		if ( own ) {
			return `var(${ own.name })`;
		}
		const [ red, green, blue ] = rgb( hex );
		const nearest = properties.reduce(
			( best, property ) => {
				const distance =
					( property.rgb[ 0 ] - red ) ** 2 +
					( property.rgb[ 1 ] - green ) ** 2 +
					( property.rgb[ 2 ] - blue ) ** 2;
				return distance < best.distance ? { property, distance } : best;
			},
			{ property: properties[ 0 ], distance: Number.POSITIVE_INFINITY }
		).property;
		moved.add( `${ written } as ${ nearest.name }` );
		return `var(${ nearest.name })`;
	};
	const root = postcss.parse( css );
	root.walkDecls( ( declaration ) => {
		// The brand's own properties are set already; set again, one would come to name itself.
		if ( properties.some( ( { name } ) => name === declaration.prop ) ) {
			declaration.remove();
			return;
		}
		declaration.value = outsideStringsAndUrls( declaration.value, ( plain ) =>
			plain.replace( /(?<![\w-])#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])/giu, recoloured )
		);
	} );
	return { css: root.toString(), moved: [ ...moved ] };
}

function outsideStringsAndUrls( value: string, change: ( plain: string ) => string ): string {
	let out = '';
	let plain = '';
	for ( let at = 0; at < value.length;  ) {
		const quote = value[ at ] === '"' || value[ at ] === "'" ? value[ at ] : undefined;
		const url = /^url\(/iu.test( value.slice( at, at + 4 ) );
		if ( ! quote && ! url ) {
			plain += value[ at ];
			at += 1;
			continue;
		}
		out += change( plain );
		plain = '';
		let end = at + ( url ? 4 : 1 );
		if ( quote ) {
			while ( end < value.length && value[ end ] !== quote ) {
				end += value[ end ] === '\\' ? 2 : 1;
			}
			end += 1;
		} else {
			let inner: string | undefined;
			while ( end < value.length && ( inner !== undefined || value[ end ] !== ')' ) ) {
				if ( inner === undefined && ( value[ end ] === '"' || value[ end ] === "'" ) ) {
					inner = value[ end ];
				} else if ( inner !== undefined && value[ end ] === inner ) {
					inner = undefined;
				}
				end += value[ end ] === '\\' ? 2 : 1;
			}
			end += 1;
		}
		out += value.slice( at, end );
		at = end;
	}
	return out + change( plain );
}

function facesSaid( tokens: BrandTokens, manifest?: FontManifest | null ): string {
	const families = new Map< string, Set< number > >();
	const add = ( family: string, weights: number[] ) => {
		const set = families.get( family ) ?? new Set< number >();
		weights.forEach( ( weight ) => set.add( weight ) );
		families.set( family, set );
	};
	const faces = tokens.typography.fontFamilies;
	add( faces.display.family, [ faces.display.weight, ...( manifest?.display.weights ?? [] ) ] );
	add( faces.body.family, [ faces.body.weight, 400, 700, ...( manifest?.body.weights ?? [] ) ] );
	if ( faces.heading ) {
		add( faces.heading.family, [ faces.heading.weight ] );
	}
	return [ ...families ]
		.map(
			( [ family, weights ] ) =>
				`- font-family: "${ family }" (weights ${ [ ...weights ]
					.sort( ( a, b ) => a - b )
					.join( ', ' ) })`
		)
		.join( '\n' );
}

/** A picture as a model sees it whole: no longer than its long-edge limit, nor larger than its pixel limit. */
async function picture( bytes: Uint8Array ): Promise< TextContent > {
	const image = await pixels.decode( bytes );
	const scale = Math.min(
		1,
		SEEN_EDGE / Math.max( image.width, image.height ),
		Math.sqrt( SEEN_PIXELS / ( image.width * image.height ) )
	);
	const seen =
		scale < 1
			? pixels.resize(
					image,
					Math.max( 1, Math.round( image.width * scale ) ),
					Math.max( 1, Math.round( image.height * scale ) )
			  )
			: image;
	return { type: 'image', bytes: await pixels.jpeg( seen, 88 ), mediaType: 'image/jpeg' };
}

const fenced = ( text: string, lang: string ) =>
	new RegExp( '```' + lang + '\\s*\\n([\\s\\S]*?)```' ).exec( text )?.[ 1 ]?.trim() ?? '';

/** A reply as a take: its crops, its markup and its styles; none where it gave no markup or styles. */
function takeOf( text: string ): Take | undefined {
	const html = fenced( text, 'html' );
	const css = fenced( text, 'css' );
	if ( ! html || ! css ) {
		return undefined;
	}
	let crops: Crop[] = [];
	const json = fenced( text, 'json' );
	if ( json ) {
		let read: { crops?: unknown };
		try {
			read = JSON.parse( json ) as { crops?: unknown };
		} catch {
			return undefined;
		}
		if ( Array.isArray( read.crops ) ) {
			crops = read.crops.filter(
				( crop ): crop is Crop =>
					typeof crop === 'object' &&
					crop !== null &&
					typeof ( crop as Crop ).file === 'string' &&
					/^[a-z0-9][a-z0-9-]*\.(?:jpg|png)$/u.test(
						( crop as Crop ).file.replace( /^assets\//u, '' )
					) &&
					[ 'x', 'y', 'width', 'height' ].every( ( key ) =>
						Number.isFinite( ( crop as Record< string, unknown > )[ key ] )
					)
			);
		}
	}
	return {
		crops: crops.map( ( crop ) => ( {
			...crop,
			file: crop.file.replace( /^assets\//u, '' ),
			from: crop.from === 'painting' ? 'painting' : 'plate',
		} ) ),
		html,
		css,
	};
}

const PLATE_CANVAS = { width: 1536, height: 1024 };

/**
 * The painting painted again without its words and controls, so its pictures can be cut whole. None
 * where the painter can't be shown a picture, or fails.
 */
async function plateOf(
	caps: Capabilities,
	part: PartToWrite,
	painting: pixels.Pixels
): Promise< pixels.Pixels | undefined > {
	const { width, height } = PLATE_CANVAS;
	if ( painting.width !== width || painting.height > height ) {
		return undefined;
	}
	const foot = pixels.crop( painting, 0, painting.height - 4, width, 4 );
	const canvas = pixels.blank( width, height, pixels.edgeColour( foot ) );
	pixels.paste( canvas, painting, 0, 0 );
	try {
		const plate = await caps.paint( {
			operation: `plate:${ part.id }`,
			prompt: PLATE_PROMPT,
			size: `${ width }x${ height }`,
			quality: 'medium',
			references: [
				{
					name: 'section.png',
					bytes: await pixels.png( canvas ),
					mediaType: 'image/png',
					description: 'The section as painted.',
				},
			],
			mustSeeReferences: true,
			signal: caps.signal,
		} );
		return pixels.crop(
			pixels.resize( await pixels.decode( plate ), width, height ),
			0,
			0,
			width,
			painting.height
		);
	} catch {
		caps.signal?.throwIfAborted();
		return undefined;
	}
}

/** The brief for a part with no plate: every crop is cut from the painting itself. */
function briefWithoutPlate( brief: string, width: number, height: number ): string {
	return brief.replace(
		/Image 2 is the same picture[\s\S]*?never by their pixel size\./u,
		`There is no copy of Image 1 with its words removed. You cannot draw pictures; you can only use crops of Image 1, with "from": "painting": box each photograph and illustration tightly to the picture alone, keeping the words, buttons and boxes set over it out of the crop wherever the picture allows, and set those words live over or beside it. Give crop boxes in the pixels of Image 1 (${ width }x${ height }); they are cut at twice that size, so size them in CSS by layout, never by their pixel size.`
	);
}

const UNREAD_TAKE =
	'Your answer could not be read: it needs the json crops block (valid JSON), the html block and the css block. Give the complete section again in the four-part form.';

function ownNames( take: Take, part: string ): Take {
	let { html, css } = take;
	const crops = take.crops.map( ( crop ) => {
		if ( crop.file.startsWith( `${ part }-` ) ) {
			return crop;
		}
		const file = `${ part }-${ crop.file }`;
		html = html.split( `assets/${ crop.file }` ).join( `assets/${ file }` );
		css = css.split( `assets/${ crop.file }` ).join( `assets/${ file }` );
		return { ...crop, file };
	} );
	return { crops, html, css };
}

const offPalette = ( css: string, tokens: BrandTokens ) => {
	const { moved } = inPalette( css, tokens );
	return moved.length
		? [
				`Colours not in the brand's palette, which must be its custom properties instead: ${ moved.join(
					'; '
				) }`,
		  ]
		: [];
};

const listsPosts = ( html: string ) =>
	/data-posts="[\w-]+:\d+"/u.test( html ) && html.includes( 'data-post="title"' );

const offSize = ( css: string ) => {
	const sizes = offScale( css );
	return sizes.length
		? [ `Text sized outside the page's --text-* properties: ${ sizes.join( '; ' ) }` ]
		: [];
};

async function cropsOf(
	crops: readonly Crop[],
	painting2x: pixels.Pixels,
	plate2x: pixels.Pixels = painting2x
) {
	const width = painting2x.width / 2;
	const height = painting2x.height / 2;
	const assets: Asset[] = [];
	const facts: string[] = [];
	for ( const crop of crops ) {
		const x = Math.max( 0, Math.min( width - 1, Math.round( crop.x ) ) );
		const y = Math.max( 0, Math.min( height - 1, Math.round( crop.y ) ) );
		const w = Math.max( 1, Math.min( width - x, Math.round( crop.width ) ) );
		const h = Math.max( 1, Math.min( height - y, Math.round( crop.height ) ) );
		const cut = pixels.crop(
			crop.from === 'plate' ? plate2x : painting2x,
			x * 2,
			y * 2,
			w * 2,
			h * 2
		);
		const png = /\.png$/iu.test( crop.file );
		assets.push( {
			name: crop.file,
			bytes: png ? await pixels.png( cut ) : await pixels.jpeg( cut ),
			mediaType: png ? 'image/png' : 'image/jpeg',
		} );
		facts.push(
			`${ crop.file }: ${ w * 2 }x${ h * 2 }px, its edges average ${ pixels.edgeColour( cut ) }`
		);
	}
	return { assets, facts };
}

const dataUrl = ( asset: Asset ) =>
	`data:${ asset.mediaType };base64,${ pixels.toBase64( asset.bytes ) }`;

interface Writing {
	caps: Capabilities;
	tokens: BrandTokens;
	scale: string;
	properties: string;
	faces: string;
	href: string;
	pageCss: string;
	rounds: number;
}

// The policy runs none of the part's scripts; `unsafe-eval` is for the browser tool's own measuring.
async function drawnPart( take: Take, assets: readonly Asset[], writing: Writing ) {
	const named = new Map( assets.map( ( asset ) => [ asset.name, asset ] ) );
	const missing = new Set< string >();
	const inline = ( source: string ) =>
		source.replace( /assets\/([a-z0-9][a-z0-9-]*\.(?:jpg|png))/gu, ( match, name: string ) => {
			const asset = named.get( name );
			if ( ! asset ) {
				missing.add( `/assets/${ name }` );
				return match;
			}
			return dataUrl( asset );
		} );
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-eval'"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${
		writing.href
	}"><style>
*,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0}img{display:block;max-width:100%}
${ writing.properties }
${ writing.pageCss }
${ inline( take.css ) }</style></head><body>${ inline( take.html ) }</body></html>`;
	const drawn = await writing.caps.render( {
		html,
		views: VIEWS,
		fullPage: true,
		measure: wordsRunTogether.toString(),
		signal: writing.caps.signal,
	} );
	return drawn.map( ( view ) => ( { ...view, missing: [ ...missing ] } ) );
}

type View = Drawn & { missing: string[] };

async function writePart(
	part: PartToWrite,
	writing: Writing
): Promise< { take: Take; assets: Asset[]; collisions: string[] } | undefined > {
	const { caps } = writing;
	const painting = await pixels.decode( part.painting );
	const { width, height } = painting;
	const painting2x = pixels.resize( painting, width * 2, height * 2 );
	const plate = await plateOf( caps, part, painting );
	const plate2x = plate && pixels.resize( plate, width * 2, height * 2 );
	const brief = sectionBrief( {
		part: part.id,
		name: part.name,
		width,
		height,
		scale: writing.scale,
		opening: part.opening,
		footer: part.footer,
		words: part.words,
		posts: part.posts,
		pageCss: writing.pageCss,
		tokens: writing.properties,
		faces: writing.faces,
	} );
	const messages: TextMessage[] = [
		{
			role: 'user',
			content: [
				{ type: 'text', text: 'Image 1:' },
				await picture( part.painting ),
				...( plate
					? [
							{ type: 'text' as const, text: 'Image 2:' },
							await picture( await pixels.png( plate ) ),
					  ]
					: [] ),
				{
					type: 'text',
					text: plate ? brief : briefWithoutPlate( brief, width, height ),
				},
			],
		},
	];
	let kept:
		| { take: Take; assets: Asset[]; faults: number; drift: number; collisions: string[] }
		| undefined;
	const target = pixels.resizeToWidth( painting, DESKTOP );
	const targetPng = await pixels.png( target );
	for ( let round = 1; round <= writing.rounds; round += 1 ) {
		let reply: string;
		try {
			reply = await caps.text( {
				operation:
					round === 1 ? `page-write-part:${ part.id }` : `page-write-part-again:${ part.id }`,
				instructions: WRITER_INSTRUCTIONS,
				messages,
				maxTokens: 20000,
				signal: caps.signal,
			} );
		} catch ( error ) {
			caps.signal?.throwIfAborted();
			if ( kept ) {
				break;
			}
			throw error;
		}
		const read = takeOf( reply );
		if ( ! read ) {
			messages.push(
				{ role: 'assistant', content: reply },
				{ role: 'user', content: [ { type: 'text', text: UNREAD_TAKE } ] }
			);
			continue;
		}
		const take = ownNames( read, part.id );
		const cut = await cropsOf( take.crops, painting2x, plate2x );
		const drawn: View[] = await drawnPart( take, cut.assets, writing );
		caps.progress?.( `Looked at ${ part.name } at every width (round ${ round }).` );
		const faults = drawn.reduce(
			( sum, view ) =>
				sum + view.missing.length + ( view.overflow > 1 ? 1 : 0 ) + view.measured.length,
			0
		);
		const desktop = drawn.find( ( view ) => view.width === DESKTOP )!;
		const shot = await pixels.decode( desktop.png );
		const own = pixels.crop(
			shot,
			0,
			0,
			shot.width,
			Math.max( 1, Math.min( desktop.height, shot.height ) )
		);
		const drift =
			pixels.drift( target, own ) + Math.abs( desktop.height - target.height ) / target.height;
		const collisions = drawn.flatMap( ( view ) =>
			view.measured.map( ( collision ) => `at ${ view.width }px wide, ${ collision }` )
		);
		if ( ! kept || faults < kept.faults || ( faults === kept.faults && drift <= kept.drift ) ) {
			kept = { take, assets: cut.assets, faults, drift, collisions };
		}
		if ( round === writing.rounds ) {
			break;
		}
		messages.push( { role: 'assistant', content: reply } );
		messages.push( {
			role: 'user',
			content: [
				{ type: 'text', text: `Target: Image 1 at ${ DESKTOP }px wide.` },
				await picture( targetPng ),
				...(
					await Promise.all(
						drawn.map( async ( view ) => [
							{
								type: 'text' as const,
								text: `Your section at ${ view.width }px wide${
									view.width === DESKTOP ? ' (desktop, compare with the target)' : ''
								}:`,
							},
							await picture( view.png ),
						] )
					)
				).flat(),
				{
					type: 'text',
					text: reviewPrompt( {
						measured: [
							...offPalette( take.css, writing.tokens ),
							...offSize( take.css ),
							...( part.posts && ! listsPosts( take.html )
								? [ 'The list is not in the data-posts structure, so it would not be live.' ]
								: [] ),
							...drawn.map(
								( view ) =>
									`${ view.width }px wide on a ${ view.screen }px-tall screen: the section is ${
										view.height
									}px tall${
										view.overflow > 1 ? `, and scrolls ${ view.overflow }px sideways` : ''
									}${
										view.measured.length
											? `; words run into each other: ${ view.measured.join( '; ' ) }`
											: ''
									}${
										view.missing.length
											? `; files it could not load: ${ view.missing.join( ', ' ) }`
											: ''
									}`
							),
							...cut.facts,
						].join( '\n' ),
					} ),
				},
			],
		} );
	}
	return kept && { take: kept.take, assets: kept.assets, collisions: kept.collisions };
}

/**
 * The page written from its paintings: one shared stylesheet from all of them, then each part
 * written, drawn at five widths and written again from what its drawings show, its best take kept.
 */
export async function writePage(
	caps: Capabilities,
	page: {
		parts: readonly PartToWrite[];
		designMd: string;
		tokens: BrandTokens;
		fonts?: FontManifest | null;
		rounds?: number;
		draft?: PageDraft;
		/** Called with the draft each time more of the page is written. */
		keep?: ( draft: PageDraft ) => Promise< void >;
	}
): Promise< WrittenPage > {
	if ( page.parts.length === 0 ) {
		throw new Error( 'A page with no parts has nothing to write.' );
	}
	const canvas = ( await pixels.decode( page.parts[ 0 ].painting ) ).width;
	const scale = scaleNote( canvas, DESKTOP );
	const properties = `${ brandProperties( page.tokens ) }\n${ sizeProperties( page.tokens ) }`;
	const faces = facesSaid( page.tokens, page.fonts );
	const draft: PageDraft = page.draft ?? { parts: {} };
	if ( ! draft.pageCss ) {
		const shared = await caps.text( {
			operation: 'page-write-styles',
			instructions: WRITER_INSTRUCTIONS,
			maxTokens: 20000,
			signal: caps.signal,
			messages: [
				{
					role: 'user',
					content: [
						...(
							await Promise.all(
								page.parts.map( async ( part ) => [
									{ type: 'text' as const, text: `Section "${ part.name }":` },
									await picture( part.painting ),
								] )
							)
						).flat(),
						{
							type: 'text',
							text: sharedStylesPrompt( {
								scale,
								tokens: properties,
								faces,
								designMd: page.designMd,
							} ),
						},
					],
				},
			],
		} );
		draft.pageCss = fenced( shared, 'css' );
		if ( ! draft.pageCss ) {
			throw new Error( 'The page’s shared stylesheet came back with no styles.' );
		}
		await page.keep?.( draft );
		caps.progress?.( 'Wrote the page’s shared styles.' );
	}
	const { pageCss } = draft;
	const writing: Writing = {
		caps,
		tokens: page.tokens,
		scale,
		properties,
		faces,
		href: fontsHref( page.tokens, page.fonts ),
		pageCss,
		rounds: page.rounds ?? ROUNDS,
	};
	const queue = page.parts.filter( ( part ) => ! draft.parts[ part.id ] );
	const writers = await Promise.allSettled(
		Array.from( { length: Math.min( AT_ONCE, queue.length ) }, async () => {
			for ( let part = queue.shift(); part; part = queue.shift() ) {
				const written = await writePart( part, writing );
				if ( ! written ) {
					throw new Error(
						`${ part.name } could not be written: its writer gave no markup and styles for it.`
					);
				}
				const { take, assets, collisions } = written;
				draft.parts[ part.id ] = { html: take.html, css: take.css, assets, collisions };
				await page.keep?.( draft );
			}
		} )
	);
	const failed = writers.find( ( writer ) => writer.status === 'rejected' );
	if ( failed ) {
		throw failed.reason;
	}
	const written = page.parts.map( ( part ) => ( { ...part, ...draft.parts[ part.id ] } ) );
	const left = written.flatMap( ( part ) =>
		part.collisions.map( ( collision ) => `${ part.name }: ${ collision }.` )
	);
	const styles = inPalette(
		[ pageCss, ...written.map( ( part ) => part.css ) ].join( '\n' ),
		page.tokens
	);
	if ( styles.moved.length ) {
		left.push(
			`Colours written off the brand's palette were set as its nearest: ${ styles.moved.join(
				'; '
			) }.`
		);
	}
	return {
		parts: written.map( ( { id, html } ) => ( { id, html } ) ),
		css: `${ properties }\n${ styles.css }`,
		assets: written.flatMap( ( part ) => part.assets ),
		left,
	};
}
