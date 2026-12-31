import { __ } from '@wordpress/i18n';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Type } from 'typebox';
import { toBase64 } from '@studio/agent/core/bytes';
import { renderDesignBoard } from '@studio/agent/core/design-board';
import { DESIGN_OPTIONS } from '@studio/agent/core/design-catalog';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { checkPageUrl, isStudioSiteUrl } from '@studio/agent/core/page-urls';
import { platform } from '@studio/agent/core/platform';
import { liveSignIn } from '@studio/agent/core/site-access';
import {
	recordDesignTracksEvent,
	type DesignTracksContext,
} from '@studio/agent/core/design-tracks';
import { defineTool, LOCAL_CHANGE, type ToolResult } from './define-tool';
import { saveScreenshotFile, type ScreenshotFormat } from './screenshot-helpers';
import { textResult } from './utils';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AskUserQuestion } from '@studio/agent/core/types';
import { ToolError } from './tool-error';

const PREVIEW_VIEWPORT = { width: 1200, height: 900 } as const;

const OTHER_OPTIONS = 'Show other options';

const FRAME_FILL_RECIPE =
	'make `body` a `min-height: 100vh` flex column and give the last section `flex: 1` and a background, so the page reaches the bottom edge whatever its copy length';

const INLINE_IMAGE_MIME_TYPES: Record< string, string > = {
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.webp': 'image/webp',
};

const IMAGE_FILE = /^\s*[^<>\n]+\.(?:jpe?g|png|webp)\s*$/i;

type ReadImage = ( file: string ) => Promise< Uint8Array >;

async function imageDataUrl( file: string, readImage: ReadImage ): Promise< string > {
	let bytes: Uint8Array;
	try {
		bytes = await readImage( file );
	} catch {
		throw new Error(
			`Preview image not found: ${ file }. Generate it first, or use a solid color shape instead.`
		);
	}
	const mimeType = INLINE_IMAGE_MIME_TYPES[ file.slice( file.lastIndexOf( '.' ) ).toLowerCase() ];
	return `data:${ mimeType };base64,${ toBase64( bytes ) }`;
}

const LOCAL_IMAGE_REFERENCE =
	/(src=|url\()(["']?)((?:file:\/\/|\/)[^"')\s]+\.(?:jpe?g|png|webp))\2/gi;

// Referenced images are inlined rather than loaded by the rendered document.
// They can live anywhere, such as where an agent's own image tool saved them.
async function inlineLocalImages( html: string, readImage: ReadImage ): Promise< string > {
	const references = [ ...html.matchAll( LOCAL_IMAGE_REFERENCE ) ];
	const dataUrls = new Map< string, string >();
	for ( const [ , , , reference ] of references ) {
		if ( ! dataUrls.has( reference ) ) {
			dataUrls.set( reference, await imageDataUrl( reference, readImage ) );
		}
	}
	return html.replace(
		LOCAL_IMAGE_REFERENCE,
		( _match, prefix: string, quote: string, reference: string ) =>
			`${ prefix }${ quote }${ dataUrls.get( reference ) }${ quote }`
	);
}

type AnswerType = 'picked' | 'other_options' | 'free_form' | 'none';

function classifyAnswer( answer: string | undefined, picked: number ): AnswerType {
	if ( ! answer ) return 'none';
	if ( picked !== -1 ) return 'picked';
	if ( answer === OTHER_OPTIONS ) return 'other_options';
	return 'free_form';
}

const GRID_WIDTH = 1600;

function escapeHtml( text: string ): string {
	return text.replace( /[&<>"]/g, ( char ) => `&#${ char.charCodeAt( 0 ) };` );
}

// Without a way to ask, the previews go back to the agent: for a picker the host
// shows, or as one numbered grid image for it to show and ask about.
async function handOverOptions(
	host: StudioAgentHost,
	question: string,
	options: { label: string; description: string; image: string; url: string; buffer: Uint8Array }[],
	imageLink: ( file: string ) => string,
	picker: boolean,
	redraw: string
): Promise< ToolResult > {
	const figures = options
		.map(
			( option, index ) =>
				`<figure><img src="${ option.url }" alt=""><figcaption><b>${
					index + 1
				}</b><span><strong>${ escapeHtml( option.label ) }</strong> ${ escapeHtml(
					option.description
				) }</span></figcaption></figure>`
		)
		.join( '' );
	const grid = await pageJobs.screenshot(
		{
			html: `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:24px;width:${ GRID_WIDTH }px;box-sizing:border-box;font:18px/1.4 system-ui,sans-serif;background:#f0f0f0;color:#1e1e1e}main{display:grid;grid-template-columns:1fr 1fr;gap:24px}figure{margin:0;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.15)}img{display:block;width:100%;height:auto}figcaption{display:flex;gap:14px;align-items:center;padding:14px 18px}b{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#1e1e1e;color:#fff;font-size:20px}</style></head><body><main>${ figures }</main></body></html>`,
		},
		{ width: GRID_WIDTH, height: 600 },
		{ fullPage: true, format: 'jpeg' }
	);
	const gridFile = await saveScreenshotFile( host, grid.buffer, {
		viewportType: 'design-options',
		format: 'jpeg',
	} );
	const nextStep = `Continue with what they pick. If they pick "${ OTHER_OPTIONS }", ${ redraw }; if they describe their own, follow it.`;
	const gridImage = {
		type: 'image' as const,
		data: toBase64( grid.buffer ),
		mimeType: 'image/jpeg',
	};
	if ( picker ) {
		return {
			content: [
				gridImage,
				{
					type: 'text',
					text: `The ${ options.length } options (the grid above) are shown to the user under this tool call as a clickable picker with their previews. Do not show or list them again, and ask nothing else: end your turn now. The user's pick arrives as their next message.\n\n${ nextStep }`,
				},
				// The picker reads the options here, with the grid as their preview, in hosts
				// that drop `_meta` from what they pass it, as Cursor does.
				{
					type: 'text',
					text: JSON.stringify( {
						question,
						options: options.map( ( { label, description } ) => ( { label, description } ) ),
					} ),
				},
			],
			_meta: {
				question,
				options: options.map( ( { label, description, buffer } ) => ( {
					label,
					description,
					image: `data:image/jpeg;base64,${ toBase64( buffer ) }`,
				} ) ),
			},
		};
	}
	return {
		content: [
			gridImage,
			{
				type: 'text',
				text: [
					`Rendered the ${ options.length } options as one numbered grid image (above). The user does not see tool results, only your reply, so in this same turn:`,
					`1. Show the grid: start your reply with ![${ question }](${ imageLink(
						gridFile.path
					) })`,
					`2. Ask "${ question }" with one option per line below, label and description verbatim. Use your own question tool if you have one, such as AskUserQuestion (if it takes fewer options, leave out "${ OTHER_OPTIONS }": the user can still ask in their own words). Otherwise ask in your reply and end your turn: the user's pick arrives as their next message.`,
					...options.map(
						( option, index ) => `   ${ index + 1 }. ${ option.label }: ${ option.description }`
					),
					`   - ${ OTHER_OPTIONS }: new ones, none of these again.`,
					'',
					nextStep,
				].join( '\n' ),
			},
		],
	};
}

// Rendering and asking live in one tool so the model cannot attach preview
// images to unrelated questions.
export function createPresentDesignOptionsTool( {
	onAskUser,
	tracks,
	imageLink = ( file ) => file,
	picker = false,
}: {
	// Asks the user in Studio's own UI and waits for the pick. Without it, the
	// options go back to the agent to show.
	onAskUser?: ( questions: AskUserQuestion[] ) => Promise< Record< string, string > >;
	tracks?: DesignTracksContext;
	// How a local image is linked in the agent's reply so the host shows it to the user.
	imageLink?: ( file: string ) => string;
	// The host shows the options under the tool call as a clickable picker (an MCP App).
	picker?: boolean;
} = {} ) {
	// Previews sent to a picker travel in the conversation, so keep them light.
	const previewFormat: ScreenshotFormat = picker ? 'jpeg' : 'png';
	return defineTool(
		'present_design_options',
		`Shows the user visual options as rendered previews and ${
			onAskUser
				? 'waits for their pick'
				: picker
				? 'shows them to the user under this call as a clickable picker'
				: 'returns them as one numbered grid image for you to show and ask about, since the user does not see tool results'
		}. Use it whenever the user chooses between things they judge by eye: the look and layout drawn by pick_design, and variations of anything visual, such as fonts, colors, a section, or button styles; ask everything else ${
			onAskUser ? 'with AskUserQuestion' : 'in your reply'
		}. Pass 2–4 options, each with a \`preview\` rendered in a ${ PREVIEW_VIEWPORT.width }×${
			PREVIEW_VIEWPORT.height
		} frame: a DESIGN.md draft for a whole look, rendered as a design board with its generated \`image\` if it has one; with \`page\`, CSS layered on that page of a site, for variations of its existing design; the absolute path of an image that is the preview itself; otherwise a complete standalone HTML document, such as a layout sneak peek or a specimen of the options — inline CSS, no scripts, optionally a Google Fonts link with a fallback stack; images referenced by absolute path under the site are inlined, otherwise use solid color shapes, never web URLs. An HTML document must fill the frame to the bottom: ${ FRAME_FILL_RECIPE }; one whose content ends above the bottom of the frame is rejected. The user can also type their own answer, or pick "${ OTHER_OPTIONS }", added for you after the previews: then draw that step again with pick_design, or make new variations.`,
		{
			catalog: Type.Optional(
				Type.Union( [ Type.Literal( 'directions' ), Type.Literal( 'layouts' ) ], {
					description:
						'For options drawn by pick_design, in the order it returned them: its catalog, "directions" for a look, "layouts" for a layout. Leave it out for variations.',
				} )
			),
			question: Type.String( {
				description: 'The question shown above the options, e.g. "Which look should I build?".',
			} ),
			page: Type.Optional(
				Type.String( {
					description:
						"For variations of a site's existing design: the URL of one of its existing pages to show them on. Each option's `preview` is then CSS layered on that page: override the site's preset variables on `body` (`--wp--preset--color--<slug>`, `--wp--preset--font-family--<slug>`) or its blocks' styles, starting with an `@import` of the Google Fonts a font option needs.",
				} )
			),
			section: Type.Optional(
				Type.String( {
					description:
						'With `page`: a CSS selector of the part of the page the variations change, such as `header` or `footer`, where the frame starts instead of at the top.',
				} )
			),
			options: Type.Array(
				Type.Object( {
					label: Type.String( {
						description:
							'Short option label: the entry name for a pick_design option, e.g. "Noir" or "Broadsheet".',
					} ),
					description: Type.String( {
						description: 'One sentence on the feel of this option.',
					} ),
					preview: Type.String( {
						description:
							'A DESIGN.md draft (front matter and Overview) for a look, CSS for the `page`, the absolute path of an image, or a complete HTML document.',
					} ),
					image: Type.Optional(
						Type.String( {
							description: 'For a look: absolute path of the look image.',
						} )
					),
				} ),
				{
					minItems: 2,
					maxItems: DESIGN_OPTIONS,
					description: 'The options, in the order pick_design returned them when it drew them.',
				}
			),
		},
		async ( args, context ) => {
			if ( args.options.length < 2 || args.options.length > DESIGN_OPTIONS ) {
				throw new Error( `Present between 2 and ${ DESIGN_OPTIONS } options.` );
			}
			if ( args.section && ! args.page ) {
				throw new Error( '`section` needs `page`.' );
			}
			const stylesheet =
				! args.page &&
				args.options.find(
					( { preview } ) => ! /^\s*(---|<)/.test( preview ) && ! IMAGE_FILE.test( preview )
				);
			if ( stylesheet ) {
				throw new Error(
					`The preview of "${ stylesheet.label }" is CSS, not an HTML document: pass the site page it applies to as \`page\`.`
				);
			}
			const page = args.page
				? {
						url: args.page,
						allowUrl: await checkPageUrl( args.page, context.host, context.liveSite?.url ),
						signIn: liveSignIn( context, args.page ),
						siteCertificate: await isStudioSiteUrl( args.page, context.host ),
				  }
				: undefined;
			const { liveSite } = context;
			// A live site's images are on its server, where a `file:` reference names a path.
			const readImage = liveSite
				? ( reference: string ) =>
						liveSite.files.read(
							reference.startsWith( 'file://' )
								? decodeURIComponent( new URL( reference ).pathname )
								: reference
						)
				: platform().readFile;
			context.onProgress( `Rendering ${ args.options.length } previews…` );
			const options = await Promise.all(
				args.options.map( async ( option, index ) => {
					let capture;
					try {
						const isImage = ! page && IMAGE_FILE.test( option.preview );
						const isDocument =
							! page && ! isImage && ! option.preview.trimStart().startsWith( '---' );
						const captureOptions = {
							fullPage: false,
							format: previewFormat,
							deviceScaleFactor: picker ? 0.5 : undefined,
						};
						capture = page
							? await pageJobs.screenshot(
									{ url: page.url, signIn: page.signIn },
									PREVIEW_VIEWPORT,
									{
										...captureOptions,
										allowUrl: page.allowUrl,
										siteCertificate: page.siteCertificate,
										css: option.preview,
										scrollTo: args.section,
									}
							  )
							: await pageJobs.screenshot(
									{
										html: isImage
											? `<body style="margin:0"><img src="${ await imageDataUrl(
													option.preview.trim(),
													readImage
											  ) }" style="display:block;width:100%"></body>`
											: await inlineLocalImages(
													isDocument
														? option.preview
														: renderDesignBoard( option.preview, option.image ),
													readImage
											  ),
									},
									PREVIEW_VIEWPORT,
									captureOptions
							  );
						if ( isDocument && capture.contentHeight < PREVIEW_VIEWPORT.height ) {
							throw new Error(
								`the sneak peek's content ends at ${ capture.contentHeight }px of the ${ PREVIEW_VIEWPORT.height }px frame, leaving the bottom empty. Fix it and present the options again: ${ FRAME_FILL_RECIPE }, or add the next section.`
							);
						}
					} catch ( error ) {
						throw new ToolError(
							`Option ${ index + 1 } ("${ option.label }"): ${
								error instanceof Error ? error.message : String( error )
							}`,
							error
						);
					}
					const file = await saveScreenshotFile( context.host, capture.buffer, {
						viewportType: `preview-${ index + 1 }`,
						format: previewFormat,
					} );
					return {
						label: option.label,
						description: option.description,
						image: file.path,
						url: file.fileUrl,
						buffer: capture.buffer,
					};
				} )
			);
			if ( ! onAskUser ) {
				return handOverOptions(
					context.host,
					args.question,
					options,
					imageLink,
					picker,
					args.catalog
						? 'draw that step again with pick_design'
						: 'make new variations, none of these again'
				);
			}
			const answers = await onAskUser( [
				{
					question: args.question,
					options: [
						...options.map( ( { label, description, image } ) => ( {
							label,
							description,
							image,
						} ) ),
						{ label: OTHER_OPTIONS, description: 'New ones, none of these again.' },
					],
					allowFreeForm: true,
				},
			] );
			const answer = answers[ args.question ];
			const picked = answer ? options.findIndex( ( option ) => option.label === answer ) : -1;
			await recordDesignTracksEvent(
				context.host,
				TRACKS_EVENTS.CODE_DESIGN_OPTION_PICKED,
				tracks,
				{
					catalog: args.catalog ?? 'variation',
					options_count: options.length,
					answer_type: classifyAnswer( answer, picked ),
					picked: picked === -1 ? undefined : options[ picked ].label,
					pick_index: picked === -1 ? undefined : picked + 1,
				}
			);
			if ( ! answer ) {
				return textResult( 'The user did not answer.' );
			}
			return textResult(
				picked === -1
					? `The user answered: ${ answer }`
					: `The user picked option ${ picked + 1 }: ${ answer }`
			);
		},
		{
			settlesPendingWork: true,
			title: () => __( 'Present design options' ),
			annotations: LOCAL_CHANGE,
			promptSnippet:
				'Show the user visual options, such as a look, a layout, or variations of fonts, colors or a section, as rendered previews to pick from',
		}
	);
}
