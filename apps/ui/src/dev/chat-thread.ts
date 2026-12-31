import { SKIPPED_QUESTION } from '@studio/agent/protocol/tools';
import editorial from '@/features/account/account-prompt/assets/site-1.png?inline';
import architecture from '@/features/account/account-prompt/assets/site-2.png?inline';
import collection from '@/features/account/account-prompt/assets/site-3.png?inline';
import { makeSession } from '@/test/in-memory-connector';
import { createChatWriter } from './chat-samples';

export const draftDecision = {
	question: 'Replace the headline on the Repose homepage',
	options: [
		{ label: 'Approve', description: '' },
		{ label: 'Decline', description: '' },
	],
	confirmation: {
		details: [ 'Only the local draft will change. The live site will stay as it is.' ],
	},
};

const images = new Map( [
	[ '/shots/editorial.png', editorial ],
	[ '/shots/architecture.png', architecture ],
	[ '/shots/repose.png', collection ],
] );

export async function readThreadImage( path: string ) {
	const url = images.get( path );
	if ( ! url ) throw new Error( 'Unknown sample image' );
	const image = await fetch( url );
	return { name: path, mimeType: 'image/png', data: await image.arrayBuffer() };
}

export function createChatThread() {
	const now = Date.now();
	const minute = 60_000;
	const parent = makeSession( { id: 'repose', title: 'Repose homepage' } );
	const branch = makeSession( { id: 'repose-headline', title: 'A warmer headline' } );
	const t = createChatWriter( now - 24 * 60 * minute );
	t.prompt( 'We’re launching our first bouclé collection. Can you help with the Repose homepage?', {
		attachments: [
			{ kind: 'file', name: 'Autumn brief.pdf', mimeType: 'application/pdf', size: 42800 },
		],
	} );
	t.assistant( 'What do you want someone to notice first?' );
	t.closed();
	t.prompt( 'The fabric. You should almost be able to feel it.' );
	t.prompt( 'These are the two sites I keep coming back to.', {
		attachments: [
			{ id: 'type', kind: 'image', name: 'Editorial.png', previewDataUrl: editorial },
			{ id: 'space', kind: 'image', name: 'Architecture.png', previewDataUrl: architecture },
		],
	} );
	t.assistant( 'One uses oversized type. The other leaves a lot of space around the images.' );
	t.question(
		'Which direction feels closer?',
		[
			{ label: 'Bold type', image: '/shots/editorial.png' },
			{ label: 'Room for the photo', image: '/shots/architecture.png' },
		],
		{ selectedLabel: 'Room for the photo' }
	);
	t.question( 'What should the button say?', [ { label: 'Shop now' }, { label: 'See more' } ], {
		selectedLabel: 'Shop the collection',
	} );
	t.assistant(
		'I’ll let the sofa fill the first screen and tuck the headline into the lower left.'
	);
	t.closed();

	t.prompt( 'Try that with the rust sofa.' );
	t.assistant( 'I’ll check the homepage template first.', {
		name: 'Read',
		args: { path: 'templates/front-page.html' },
		result: '<!-- wp:pattern {"slug":"repose/hero"} /-->',
	} );
	t.prompt( 'Keep the white navigation bar, though.', { source: 'steer' } );
	t.assistant( {
		name: 'Edit',
		args: { path: 'patterns/hero.php' },
		result: 'Updated the cover block.',
		details: {
			diff: '@@ -1,2 +1,2 @@\n-<h1>New arrivals</h1>\n+<h1>The Bouclé Collection</h1>\n <a href="/shop">Shop the collection</a>',
		},
	} );
	t.assistant( 'The navigation is untouched. Here’s the first pass.' );
	t.images( [ '/shots/repose.png' ] );
	t.closed();

	t.prompt( 'Two small changes', {
		visualAnnotations: [
			{
				tag: 'h1',
				elementLabel: 'Heading',
				nearbyText: 'The Bouclé Collection',
				comment: 'Give this a bit more space.',
			},
			{
				tag: 'a',
				elementLabel: 'Button',
				nearbyText: 'Shop the collection',
				comment: 'Make this easier to tap on a phone.',
			},
		],
	} );
	t.assistant( 'I added space above the heading and increased the button height to 48 pixels.' );
	const spacing = t.entries.at( -1 )!.id;
	t.closed();
	t.prompt( 'Can I see the CSS?', {
		reply: {
			sessionId: parent.id,
			entryId: spacing,
			excerpt: 'increased the button height to 48 pixels',
		},
	} );
	t.assistant(
		'The extra padding only applies to the collection button.\n\n```css\n.collection-button {\n  min-height: 48px;\n  padding-inline: 24px;\n}\n```'
	);
	t.closed();

	t.resumeAt( now - 3 * 60 * minute );
	t.prompt( 'Let’s try a carousel with the other fabrics.' );
	t.question(
		'Should the slides advance automatically?',
		[ { label: 'Automatically' }, { label: 'Manually' } ],
		{ selectedLabel: SKIPPED_QUESTION }
	);
	t.closed( 'interrupted' );
	t.prompt( 'Actually, one image is enough. Can you check the shop link?' );
	t.assistant( {
		name: 'wp_cli',
		args: { command: 'post list --post_type=page' },
		result: 'The local site is offline.',
		isError: true,
	} );
	t.closed( 'error', 'The local site stopped responding. Start it and try again.' );
	t.prompt( 'It’s back up. Try again?' );
	t.assistant( {
		name: 'wp_cli',
		args: { command: 'post list --post_type=page --fields=post_name,post_status' },
		result: 'shop   publish',
	} );
	t.assistant(
		'The button opens the shop. I also checked the layout.\n\n| Screen | Headline | Button |\n| --- | --- | --- |\n| Desktop | One line | 48 px |\n| Phone | Two lines | 48 px |'
	);
	t.closed();
	t.prompt( 'Can you put the two references together again?' );
	t.assistant( 'Here they are. I borrowed the spacing from the second one.' );
	t.images( [ '/shots/editorial.png', '/shots/architecture.png' ] );
	t.closed();

	t.resumeAt( now - 49 * minute );
	t.prompt( 'Remind me where we landed on the copy?' );
	t.assistant( '**The Bouclé Collection**', 'The button says **Shop the collection**.' );
	const origin = t.entries.at( -1 )!.id;
	t.closed();
	const original = { summary: parent, entries: [ ...t.entries ] };
	t.branch( parent.id, origin );
	t.prompt( 'Could the headline sound more like an invitation?' );
	t.assistant(
		'I’d try **Come in. Stay awhile.**',
		'We can keep “The Bouclé Collection” as the smaller line above it.'
	);
	const suggestion = t.entries.at( -1 )!.id;
	t.closed();
	t.resumeAt( now - 6000 );
	t.prompt( 'Let’s try this one in the draft.', {
		reply: { sessionId: branch.id, entryId: suggestion, excerpt: 'Come in. Stay awhile.' },
	} );
	t.question( draftDecision.question, draftDecision.options, {
		confirmation: draftDecision.confirmation,
	} );
	return [ { summary: branch, entries: t.entries }, original ];
}
