import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { USAGE_CAP_ERROR_PREFIX } from '@studio/agent/protocol/errors';
import { STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import type { SessionEntry } from '@/data/core';

interface ToolCall {
	name: string;
	args?: Record< string, unknown >;
	result?: string;
	isError?: boolean;
	details?: unknown;
}

export interface ChatSample {
	title: string;
	entries: SessionEntry[];
	running?: boolean;
	pendingQuestions?: string[];
}

const START = Date.parse( '2026-10-24T09:00:00Z' );

// Builds a transcript the way the agent writes it: entries a few seconds
// apart, tool results following their calls.
function transcript( build: ( t: ReturnType< typeof createChatWriter > ) => void ): SessionEntry[] {
	const t = createChatWriter();
	build( t );
	return t.entries;
}

export function createChatWriter( start = START ) {
	const entries: SessionEntry[] = [];
	let clock = start;
	let callCount = 0;
	const add = ( entry: Record< string, unknown >, seconds = 1 ) => {
		clock += seconds * 1000;
		entries.push( {
			id: `e${ entries.length }`,
			parentId: null,
			timestamp: new Date( clock ).toISOString(),
			...entry,
		} as unknown as SessionEntry );
	};
	const custom = ( customType: string, data: unknown, seconds = 1 ) =>
		add( { type: 'custom', customType, data }, seconds );

	return {
		entries,
		resumeAt: ( time: number ) => {
			clock = time;
		},
		branch: ( sessionId: string, entryId: string ) =>
			custom( 'studio.branch_origin', { sessionId, entryId } ),
		prompt: ( text: string, extra: Record< string, unknown > = {} ) =>
			custom( 'studio.user_prompt', { text, source: 'prompt', ...extra } ),
		/** Strings are text blocks, objects tool calls; a call with a `result` gets it paired. */
		assistant: ( ...blocks: Array< string | ToolCall > ) => {
			const calls = blocks.map( ( block ) =>
				typeof block === 'string' ? block : { ...block, id: `call-${ ++callCount }` }
			);
			add(
				{
					type: 'message',
					message: {
						role: 'assistant',
						content: calls.map( ( block ) =>
							typeof block === 'string'
								? { type: 'text', text: block }
								: { type: 'toolCall', id: block.id, name: block.name, arguments: block.args ?? {} }
						),
					},
				},
				4
			);
			for ( const call of calls ) {
				if ( typeof call !== 'string' && call.result !== undefined ) {
					add( {
						type: 'message',
						message: {
							role: 'toolResult',
							toolCallId: call.id,
							content: [ { type: 'text', text: call.result } ],
							isError: call.isError,
							details: call.details,
						},
					} );
				}
			}
		},
		question: ( question: string, options: unknown[], extra: Record< string, unknown > = {} ) =>
			custom( 'studio.agent_question', { question, options, ...extra } ),
		progress: ( message: string ) => custom( 'studio.tool_progress', { message } ),
		images: ( paths: string[] ) =>
			custom( 'studio.chat_artifact', {
				version: 1,
				id: `artifact-${ entries.length }`,
				widgets: paths.map( ( path ) => ( {
					type: 'media',
					widgetProps: {
						mediaKind: 'image',
						alt: 'Screenshot',
						source: {
							type: 'local',
							path,
							name: path,
							mimeType: path.endsWith( '.png' ) ? 'image/png' : 'image/svg+xml',
						},
					},
				} ) ),
			} ),
		designSystem: () =>
			custom( 'studio.chat_artifact', {
				version: 1,
				id: `artifact-${ entries.length }`,
				widgets: [ { type: 'site-preview', widgetProps: { path: DESIGN_SYSTEM_PREVIEW_PATH } } ],
			} ),
		closed: ( status = 'success', errorMessage?: string, siteUnavailable?: boolean ) =>
			custom( 'studio.turn_closed', { status, errorMessage, siteUnavailable }, 3 ),
	};
}

// A stand-in for a site screenshot, served by the playground's
// `readLocalMediaFile`.
export function sampleImage( path: string ): string {
	const [ background, accent ] = path.includes( 'mobile' )
		? [ '#f4efe6', '#c0603a' ]
		: [ '#eef2ec', '#4f7a5a' ];
	const [ width, height ] = path.includes( 'mobile' ) ? [ 390, 640 ] : [ 1280, 800 ];
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${ width }" height="${ height }"><rect width="100%" height="100%" fill="${ background }"/><rect x="8%" y="8%" width="40%" height="6%" rx="8" fill="${ accent }"/><rect x="8%" y="20%" width="84%" height="40%" rx="12" fill="${ accent }" opacity=".35"/><rect x="8%" y="66%" width="60%" height="4%" rx="6" fill="${ accent }" opacity=".6"/><rect x="8%" y="74%" width="48%" height="4%" rx="6" fill="${ accent }" opacity=".4"/></svg>`;
}

const ATTACHMENT_PREVIEW = `data:image/svg+xml,${ encodeURIComponent( sampleImage( 'mobile' ) ) }`;

const MARKDOWN = `# Menu page plan

Here is the plan for the **Bistro Lune** menu page, with *seasonal* dishes, ~~weekly~~ monthly prices and a [reservation link](https://wordpress.org/). The theme lives in \`wp-content/themes/bistro-lune/\`.

## Sections

1. A hero with the dinner hours
2. The menu, grouped by course:
   - Starters
   - Mains
3. A reservations band

### Checklist

- [x] Keep the palette warm
- [ ] Confirm the final copy

> Prices change weekly, so they come from a pattern rather than the page content.

\`\`\`php
<?php
function bistro_lune_menu_price( $cents ) {
	return sprintf( '€%.2f', $cents / 100 );
}
\`\`\`

\`\`\`studio-example
An unknown language still reads as plain, copyable text.
\`\`\`

| Course | Dishes | Price |
| :--- | :---: | ---: |
| Starters | 4 | €9 |
| Mains | 6 | €21 |

| File | Purpose |
| --- | --- |
| \`a-very-long-filename-that-must-stay-readable-without-widening-the-conversation.php\` | A wide table scrolls inside the message |

https://example.com/a/deliberately/long/path/that/should/wrap/within/the/message/without/widening/the/chat

---

That's everything. Shall I start with the hero?`;

export const chatSamples: ChatSample[] = [
	{
		title: 'Interrupted work with an AI update',
		entries: transcript( ( t ) => {
			t.prompt( 'Change the header name to Rich Tabor on mobile and desktop.' );
			t.assistant(
				{
					name: 'Read',
					args: { path: 'wp-content/themes/bistro-lune/DESIGN.md' },
					result: 'Keep the header simple and use the existing type styles.',
				},
				{
					name: 'wp_cli',
					args: { command: 'post list --post_type=wp_template_part --fields=ID,post_title' },
					result: 'ID\tpost_title\n42\tHeader',
				}
			);
			t.assistant(
				'I’ll update the header name to “Rich Tabor” on both mobile and desktop.',
				{
					name: 'Bash',
					args: { command: 'cat wp-content/themes/bistro-lune/parts/header.html' },
					result: '<!-- wp:site-title /-->',
				},
				{
					name: 'wp_cli',
					args: { command: 'option update blogname "Rich Tabor"' },
					result: "Success: Updated 'blogname' option.",
				},
				{ name: 'take_screenshot', result: 'Screenshot saved.' }
			);
			t.closed( 'interrupted' );
		} ),
	},
	{
		title: 'Code blocks',
		entries: transcript( ( t ) => {
			t.prompt( 'Can you show me the menu price helper?' );
			t.assistant(
				`Here’s the helper, keeping the prices in cents:

\`\`\`php
<?php
function menu_price( $cents ) {
    return sprintf( '€%.2f', $cents / 100 );
}
\`\`\``
			);
			t.closed();
			t.prompt( 'And the menu layout?' );
			t.assistant(
				`Use a simple grid that adjusts to the available space:

\`\`\`css
.menu {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: 1.5rem;
}
\`\`\`

The columns stack naturally on smaller screens.`
			);
			t.closed();
		} ),
	},
	{
		title: 'Media with and without captions',
		entries: transcript( ( t ) => {
			const image = ( id: string, name: string ) => ( {
				kind: 'image',
				id,
				name,
				mimeType: 'image/svg+xml',
				size: 1200,
				previewDataUrl: ATTACHMENT_PREVIEW,
			} );
			t.prompt( '', { attachments: [ image( 'reference', 'Reference.png' ) ] } );
			t.assistant( 'What would you like to change?' );
			t.closed();
			t.prompt( '1 annotation submitted', {
				attachments: [ image( 'annotation', 'Heading.png' ) ],
				visualAnnotations: [
					{
						comment: 'Change this heading.',
						tag: 'h1',
						elementLabel: 'Heading',
						imageIds: [ 'annotation' ],
					},
				],
			} );
			t.assistant( 'I can make the heading clearer.' );
			t.closed();
			t.prompt( 'Keep the layout simple.', {
				attachments: [
					image( 'layout', 'Layout.png' ),
					{ kind: 'file', name: 'brief.pdf', mimeType: 'application/pdf', size: 20480 },
				],
			} );
			t.assistant( 'I’ll use the layout and brief together.' );
			t.closed();
			t.prompt( '', {
				attachments: [
					{ kind: 'file', name: 'brief.md', mimeType: 'text/markdown', size: 1024 },
					{ kind: 'file', name: 'notes.md', mimeType: 'text/markdown', size: 512 },
				],
			} );
			t.closed();
		} ),
	},
	{
		title: 'Back-and-forth conversation',
		entries: transcript( ( t ) => {
			t.prompt( 'Can you help me make the bistro homepage feel a little more welcoming?' );
			t.assistant(
				'Let’s start with the introduction. A short headline and a photo of the dining room would give visitors a sense of the place.',
				'What would you like people to notice first: the food, the atmosphere, or the people behind it?'
			);
			t.closed();
			t.prompt(
				'The atmosphere. It’s a small neighborhood spot, and we want that to come through.'
			);
			t.prompt( 'And keep the language casual. Nothing too fancy.' );
			t.assistant(
				'How about **“Good food. Familiar faces.”** for the headline?',
				'Underneath: “Seasonal cooking, a table by the window, and a reason to stay a little longer. Come spend an evening with us.”',
				'The reservation button can sit just below that, with the opening hours nearby.'
			);
			t.closed();
			t.prompt( 'I like that. Could the button say “Book a table”?' );
			t.assistant( 'Yes—**Book a table** is clear and fits the tone.' );
			t.closed();
			t.prompt( 'Great. Let’s use that.' );
			t.assistant(
				'Here’s the copy together:\n\n**Good food. Familiar faces.**\n\nSeasonal cooking, a table by the window, and a reason to stay a little longer. Come spend an evening with us.\n\n**Book a table**'
			);
			t.closed();
		} ),
	},
	{
		title: 'Speaker groups with activity and questions',
		entries: transcript( ( t ) => {
			t.prompt( 'Keep the new colors.' );
			t.prompt( 'And leave the layout as it is.' );
			t.assistant( 'I’ll check the current palette.', {
				name: 'Read',
				args: { file_path: 'theme.json' },
				result: 'Blue and lime palette.',
			} );
			t.question(
				'How do you feel about the new colors?',
				[
					{ label: 'Love them', description: 'Keep the blue-and-lime palette.' },
					{ label: 'Try another palette', description: 'Explore a different combination.' },
				],
				{ selectedLabel: 'Love them' }
			);
			t.assistant( 'Great—we’ll keep these colors.', 'No changes made.' );
			t.closed();
			t.prompt( 'What should we work on next?' );
			t.question(
				'What would you like to do next?',
				[ { label: 'Update content', description: 'Change text or images on your site.' } ],
				{ selectedLabel: 'Update content' }
			);
			t.question(
				'Which content should we update?',
				[
					{ label: 'Headings and text', description: 'Revise the headlines and descriptions.' },
					{ label: 'Images', description: 'Replace or update photos.' },
				],
				{ selectedLabel: STOPPED_WITHOUT_ANSWER }
			);
			t.closed();
			t.prompt( 'Let’s leave it there for now.' );
			t.prompt( 'Thanks.' );
			t.assistant( 'You’re welcome.' );
			t.closed();
		} ),
	},
	{
		title: 'Prompt with attachments, Markdown reply',
		entries: transcript( ( t ) => {
			t.prompt(
				'Plan a menu page for the bistro. Keep it warm and simple, list the courses, and show me the code you would use for prices.',
				{
					attachments: [
						{
							kind: 'image',
							id: 'sketch',
							name: 'menu-sketch.svg',
							mimeType: 'image/svg+xml',
							size: 1200,
							previewDataUrl: ATTACHMENT_PREVIEW,
						},
						{ kind: 'file', name: 'menu-2026.pdf', mimeType: 'application/pdf', size: 20480 },
					],
				}
			);
			t.assistant( MARKDOWN );
			t.closed();
		} ),
	},
	{
		title: 'Tool calls: read, edit with a diff, commands, an error',
		entries: transcript( ( t ) => {
			t.prompt( 'Tidy the header and set the tagline.' );
			t.assistant( {
				name: 'Skill',
				args: { name: 'lookbook-post' },
				result: '# Lookbook post\n\n1. Ask for the season.\n2. Use the gallery pattern.',
				details: {
					skill: {
						name: 'lookbook-post',
						description: 'Lay out a seasonal lookbook post with the gallery pattern.',
					},
				},
			} );
			t.assistant( 'Let me read the header first.', {
				name: 'Read',
				args: { path: 'wp-content/themes/bistro-lune/parts/header.html' },
				result:
					'<!-- wp:group {"className":"site-header"} -->\n<div class="wp-block-group site-header">…</div>\n<!-- /wp:group -->',
			} );
			t.assistant( {
				name: 'Edit',
				args: {
					path: 'wp-content/themes/bistro-lune/parts/header.html',
					edits: [ { oldText: 'site-header', newText: 'site-header is-sticky' } ],
				},
				result: 'Successfully replaced 1 block(s).',
				details: {
					diff: '@@ -1,3 +1,3 @@\n-<!-- wp:group {"className":"site-header"} -->\n+<!-- wp:group {"className":"site-header is-sticky"} -->\n <div class="wp-block-group site-header">…</div>',
				},
			} );
			t.assistant(
				{
					name: 'wp_cli',
					args: { command: 'option update blogdescription "Seasonal French cooking"' },
					result: "Success: Updated 'blogdescription' option.",
				},
				{
					name: 'wp_cli',
					args: { command: 'theme mod set header_sticky 1' },
					result: "Error: 'mod' is not a registered subcommand of 'theme'.",
					isError: true,
				},
				{
					name: 'Bash',
					args: { command: 'ls wp-content/themes/bistro-lune/parts' },
					result: 'footer.html\nheader.html',
				}
			);
			t.assistant(
				'The header is now sticky and the tagline reads **Seasonal French cooking**. The `theme mod` command failed, but the block attribute already covers it.'
			);
			t.closed();
		} ),
	},
	{
		title: 'Running turn with a tool in progress',
		running: true,
		entries: transcript( ( t ) => {
			t.prompt( 'Add a footer with the address.' );
			t.assistant( 'Let me look at the footer part.', {
				name: 'Read',
				args: { path: 'wp-content/themes/bistro-lune/parts/footer.html' },
			} );
			t.progress( 'Reading the footer template…' );
		} ),
	},
	{
		title: 'Streaming an incomplete reply',
		running: true,
		entries: transcript( ( t ) => {
			t.prompt( 'Describe the homepage.' );
			t.assistant(
				'The **homepage** is ready. I’m still working on `navigation\n\n```css\n.hero {\n  padding: 2rem;'
			);
		} ),
	},
	{
		title: 'Pending questions',
		running: true,
		pendingQuestions: [
			'Which page should I add next?',
			'How should the gallery be laid out?',
			'What should each photo show?',
		],
		entries: transcript( ( t ) => {
			t.prompt( 'Ask me what to build next.' );
			t.assistant( 'Three quick questions before I start.', { name: 'AskUserQuestion' } );
			t.question( 'Which page should I add next?', [
				{ label: 'Reservations', description: 'A booking form with opening hours.' },
				{ label: 'Gallery', description: 'Photos of the dining room and dishes.' },
				{ label: 'Private events', description: 'Menus and contact for groups.' },
			] );
			t.question( 'How should the gallery be laid out?', [
				{ label: 'Masonry', description: 'Mixed heights in columns.' },
				{ label: 'Grid', description: 'Even squares.' },
			] );
			t.question( 'What should each photo show?', [
				{ label: 'Captions', description: 'A short description below each photo.' },
				{ label: 'Photo only', description: 'Keep the gallery focused on the images.' },
			] );
		} ),
	},
	{
		title: 'Pending confirmation card',
		running: true,
		pendingQuestions: [ 'Push “Bistro” to https://bistro.wordpress.com' ],
		entries: transcript( ( t ) => {
			t.prompt( 'Publish my site.' );
			t.assistant( 'Bistro has one connected site. I’ll confirm it before publishing.' );
			t.question(
				'Push “Bistro” to https://bistro.wordpress.com',
				[
					{ label: 'Approve', description: '' },
					{ label: 'Decline', description: '' },
				],
				{
					confirmation: {
						details: [
							'Replaces the remote site’s database with the local site’s.',
							'Overwrites files in the remote site’s wp-content with the local site’s, including the custom “bistro-lune” theme at /Users/demo/Studio/bistro/wp-content/themes/bistro-lune.',
							'The remote site keeps its domain and its users.',
						],
					},
				}
			);
		} ),
	},
	{
		title: 'Skipped question',
		entries: transcript( ( t ) => {
			t.question(
				'What would you like to work on next?',
				[
					{ label: 'Edit my site', description: 'Update content or styling on your current site.' },
					{ label: 'Explore ideas', description: 'Brainstorm ideas for your website.' },
					{
						label: 'Just testing',
						description: 'Try the question tool without making any changes.',
					},
				],
				{ selectedLabel: STOPPED_WITHOUT_ANSWER }
			);
			t.closed();
		} ),
	},
	{
		title: 'Pending image picker',
		pendingQuestions: [ 'Which look should I build?' ],
		entries: transcript( ( t ) => {
			t.prompt( 'Show me some looks.' );
			t.assistant( 'Here are three looks.', { name: 'present_design_options' } );
			t.question( 'Which look should I build?', [
				{ label: 'Garden', description: 'Green and calm.', image: '/shots/desktop.svg' },
				{ label: 'Terracotta', description: 'Warm and earthy.', image: '/shots/mobile.svg' },
				{ label: 'Plain', description: 'No image for this one.' },
			] );
		} ),
	},
	{
		title: 'Image picker left unanswered when the run ended',
		entries: transcript( ( t ) => {
			t.prompt( 'Show me some looks.' );
			t.assistant( 'Here are two looks.', { name: 'present_design_options' } );
			t.question( 'Which look should I build?', [
				{ label: 'Garden', description: 'Green and calm.', image: '/shots/desktop.svg' },
				{ label: 'Terracotta', description: 'Warm and earthy.', image: '/shots/mobile.svg' },
			] );
		} ),
	},
	{
		title: 'Questions that end the turn',
		entries: transcript( ( t ) => {
			t.prompt( 'Ask me what to build next.' );
			t.assistant( 'Two quick questions before I start.', { name: 'AskUserQuestion' } );
			t.question(
				'Which page should I add next?',
				[
					{ label: 'Reservations', description: 'A booking form with opening hours.' },
					{ label: 'Gallery', description: 'Photos of the dining room and dishes.' },
				],
				{ endsTurn: true }
			);
			t.question(
				'How should the gallery be laid out?',
				[
					{ label: 'Masonry', description: 'Mixed heights in columns.' },
					{ label: 'Grid', description: 'Even squares.' },
				],
				{ endsTurn: true }
			);
			t.closed();
		} ),
	},
	{
		title: 'A question that ended the turn, answered in the user’s own words',
		entries: transcript( ( t ) => {
			t.prompt( 'Ask me what to build next.' );
			t.assistant( 'One quick question before I start.', { name: 'AskUserQuestion' } );
			t.question(
				'Which page should I add next?',
				[
					{ label: 'Reservations', description: 'A booking form with opening hours.' },
					{ label: 'Gallery', description: 'Photos of the dining room and dishes.' },
				],
				{ endsTurn: true }
			);
			t.closed();
			t.prompt( 'A page for our wine list, please.' );
			t.assistant( 'A **Wine list** page. I will build it now.' );
			t.closed();
		} ),
	},
	{
		title: 'Answered questions, one typed in the composer',
		entries: transcript( ( t ) => {
			t.prompt( 'Ask me what to build next.' );
			t.assistant( 'Two quick questions before I start.', { name: 'AskUserQuestion' } );
			t.question(
				'Which page should I add next?',
				[
					{ label: 'Reservations', description: 'A booking form with opening hours.' },
					{ label: 'Gallery', description: 'Photos of the dining room and dishes.' },
				],
				{ selectedLabel: 'Gallery' }
			);
			t.question(
				'How should the gallery be laid out?',
				[
					{ label: 'Masonry', description: 'Mixed heights in columns.' },
					{ label: 'Grid', description: 'Even squares.' },
				],
				{ selectedLabel: 'A single slideshow, please' }
			);
			t.assistant( 'A **Gallery** page as a single slideshow. I will build it now.' );
			t.closed();
		} ),
	},
	{
		title: 'Screenshots',
		entries: transcript( ( t ) => {
			t.prompt( 'Show me the site.' );
			t.assistant( 'Here is the current home page on desktop and mobile.' );
			t.images( [ '/shots/desktop.svg', '/shots/mobile.svg' ] );
			t.closed();
		} ),
	},
	{
		title: 'Design system update',
		entries: transcript( ( t ) => {
			t.prompt( 'Refresh my colour scheme, something warmer.' );
			t.assistant( {
				name: 'Edit',
				args: {
					path: 'DESIGN.md',
					edits: [ { oldText: 'primary: "#2f5d8a"', newText: 'primary: "#c0603a"' } ],
				},
				result: 'Successfully replaced 1 block(s).',
			} );
			t.designSystem();
			t.assistant( `Updated the [Design System](${ DESIGN_SYSTEM_PREVIEW_PATH }).` );
			t.closed();
		} ),
	},
	{
		title: 'Preview annotations',
		entries: transcript( ( t ) => {
			t.prompt( '2 annotations submitted', {
				visualAnnotations: [
					{
						comment: 'Make this heading larger.',
						tag: 'h1',
						elementLabel: 'Heading',
						nearbyText: 'Bistro Lune',
					},
					{
						comment: 'Use the accent color here.',
						tag: 'a',
						elementLabel: 'Button',
						nearbyText: 'Book a table',
					},
				],
			} );
			t.assistant( 'I enlarged the heading and switched the button to the accent color.' );
			t.closed();
		} ),
	},
	{
		title: 'Site that can’t be accessed',
		entries: transcript( ( t ) => {
			t.prompt( 'What happened?' );
			t.assistant(
				'I can’t access the site, so I can’t update the Gear page. It may have been deleted. I can still help you plan the rental directory here.'
			);
			t.closed( 'success', undefined, true );
			t.prompt( 'What would go on the page?' );
			t.assistant( 'A grid of skis, boots and poles, with a photo and a short description each.' );
			t.closed( 'success', undefined, true );
		} ),
	},
	{
		title: 'Markers: error, interrupted, usage cap, access required, blocked',
		entries: transcript( ( t ) => {
			t.prompt( 'Publish it to WordPress.com.' );
			t.closed( 'error', 'The AI provider is overloaded (529). Try again in a moment.' );
			t.prompt( 'Add a footer with the address.' );
			t.assistant( 'Let me look at the footer part.', {
				name: 'Read',
				args: { path: 'parts/footer.html' },
				result: '<!-- wp:group -->…',
			} );
			t.closed( 'interrupted' );
			t.prompt( 'Try again.' );
			t.closed( 'error', USAGE_CAP_ERROR_PREFIX );
			t.prompt( 'Try once more.' );
			t.closed( 'error', 'studio_code_ai_access_required' );
			t.prompt( 'And again.' );
			t.closed( 'error', 'studio_code_ai_disabled' );
		} ),
	},
];
