import { expect, it } from 'vitest';
import { summarizeAiSessionEntries } from '../summarize-entries';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

it( 'extending a summary at every append matches rereading the entire session', async () => {
	const timestamp = '2026-05-12T17:00:00.000Z';
	const header = { type: 'session', id: 'session-1', timestamp } as const;
	const file = 'session:session-1';
	const date = async () => timestamp;
	const entries = [
		{ type: 'custom', customType: 'studio.user_prompt', data: { source: 'ask_user', text: 'No' } },
		{ type: 'custom', customType: 'studio.user_prompt', data: { source: 'prompt', text: 'First' } },
		{
			type: 'custom',
			customType: 'studio.site_selected',
			data: { siteName: 'Remote', remoteSite: 'wpcom:2' },
		},
		{
			type: 'message',
			message: { role: 'assistant', content: [ { type: 'text', text: ' A\n reply. ' } ] },
		},
		{ type: 'custom', customType: 'studio.turn_closed', data: { status: 'error' } },
		{ type: 'custom', customType: 'studio.user_prompt', data: { source: 'prompt', text: 'Later' } },
		{ type: 'message', message: { role: 'assistant', content: [ { type: 'toolCall' } ] } },
		{ type: 'custom', customType: 'studio.site_selected', data: { siteName: 'Local' } },
		{ type: 'custom', customType: 'studio.turn_closed', data: { status: 'interrupted' } },
		{
			type: 'message',
			message: { role: 'assistant', content: [ { type: 'text', text: 'Long '.repeat( 60 ) } ] },
		},
		{ type: 'custom', customType: 'studio.turn_closed', data: { status: 'success' } },
	].map(
		( entry, index ) =>
			( {
				...entry,
				id: String( index ),
				parentId: index ? String( index - 1 ) : null,
				timestamp: new Date( Date.parse( timestamp ) + index + 1 ).toISOString(),
			} ) as SessionEntry
	);
	let summary = await summarizeAiSessionEntries( file, [ header ], date );
	for ( const [ index, entry ] of entries.entries() ) {
		summary = await summarizeAiSessionEntries( file, [ entry ], date, summary );
		expect( summary ).toStrictEqual(
			await summarizeAiSessionEntries( file, [ header, ...entries.slice( 0, index + 1 ) ], date )
		);
	}
} );
