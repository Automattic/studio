import { expect, it } from 'vitest';
import { getWritingLabel, streamingReplyEntry } from '@/data/agent-runs/streaming-reply';

it.each( [
	[ '/site/themes/cafe/style.css', 'Writing the styles' ],
	[ '/site/themes/cafe/theme.json', 'Setting colors and fonts' ],
	[ '/site/themes/cafe/parts/header.html', 'Building the header' ],
	[ '/site/themes/cafe/parts/footer.html', 'Building the footer' ],
	[ '/site/themes/cafe/templates/front-page.html', 'Building the page layout' ],
	[ '/site/plugins/cafe/cafe.php', 'Writing a file' ],
] )( 'describes a partial write to %s in plain words', ( path, expected ) => {
	const label = ( args: object, writingFor = 1000 ) =>
		getWritingLabel( [
			streamingReplyEntry( {
				entryId: 'live',
				timestamp: '2026-12-21T12:00:00.000Z',
				writingSince: Date.now() - writingFor,
				message: {
					role: 'assistant',
					content: [ { type: 'toolCall', name: 'Write', arguments: args } ],
				},
			} ),
		] );
	expect( label( { path } ) ).toBeUndefined();
	expect( label( { path, content: 'a' }, 0 ) ).toBeUndefined();
	expect( label( { path, content: 'a' } ) ).toBe( expected );
} );
