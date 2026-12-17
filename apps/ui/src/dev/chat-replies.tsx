import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import { createInMemoryConnector, makeSession, TEST_USER } from '@/test/in-memory-connector';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';
import { sampleImage } from './chat-samples';
import { createChatThread, draftDecision, readThreadImage } from './chat-thread';
import type { ActiveAgentRun } from '@studio/agent/protocol/agent-events';
import type { AgentRunEvent, SessionEntry } from '@/data/core';

const params = new URLSearchParams( location.search );
const scheme = params.get( 'scheme' ) === 'dark' ? 'dark' : 'light';
const summary = makeSession( {
	id: 'reply-preview-chat',
	title: 'A warmer welcome',
} );
function at( entry: SessionEntry, secondsAgo = 0 ): SessionEntry {
	return { ...entry, timestamp: new Date( Date.now() - secondsAgo * 1000 ).toISOString() };
}

const original = assistantTextEntry(
	'Try **Good food. Familiar faces.** for the headline.\n\nSeasonal cooking, a table by the window, and a reason to stay a little longer.'
);
const entries: SessionEntry[] = [
	at( promptEntry( 'Can we make the homepage feel more like our little corner bistro?' ), 3900 ),
	at( assistantTextEntry( 'What do regulars love about the place?' ), 3898 ),
	at( turnClosedEntry( 'success' ), 3898 ),
	at( promptEntry( 'The window tables. And the fact that we know their names.' ), 3870 ),
	at(
		assistantTextEntry(
			'Let’s lead with that. I’d put a photo of the window tables above the menu.'
		),
		3867
	),
	at( turnClosedEntry( 'success' ), 3867 ),
	at( promptEntry( 'What about the copy? Keep it casual.' ), 180 ),
	at( original, 178 ),
	at( turnClosedEntry( 'success' ), 177 ),
	at(
		{
			...promptEntry( 'Can you make this a little more personal?' ),
			data: {
				source: 'prompt',
				text: 'Can you make this a little more personal?',
				reply: {
					sessionId: summary.id,
					entryId: original.id,
					excerpt: 'Good food. Familiar faces.',
				},
			},
		} as SessionEntry,
		120
	),
	at(
		assistantTextEntry(
			'I’d go with **We saved you a seat.**',
			'It’s what you’d say to a regular walking in the door.'
		),
		118
	),
	at( turnClosedEntry( 'success' ), 117 ),
	...( params.has( 'image' )
		? [
				{
					...at( promptEntry( '' ) ),
					data: {
						source: 'prompt',
						text: '',
						attachments: [
							{
								id: 'reference',
								name: 'Header.png',
								kind: 'image',
								previewDataUrl: `data:image/svg+xml,${ encodeURIComponent(
									sampleImage( 'desktop' )
								) }`,
							},
						],
					},
				} as SessionEntry,
		  ]
		: [] ),
];
const short = params.has( 'short' ) || params.has( 'image' ) || params.has( 'legacy' );
const sessions = short ? [ { summary, entries } ] : createChatThread();
const initialId = sessions[ 0 ].summary.id;
const runs = new Map< string, ActiveAgentRun >();
if ( ! short ) {
	runs.set( 'draft', {
		runId: 'draft',
		sessionId: initialId,
		startedAt: Date.now() - 5000,
		phase: 'running',
		pendingQuestions: [ draftDecision ],
	} );
}

const connector = createInMemoryConnector(
	{
		user: { ...TEST_USER, email: '' },
		sessions,
		preferences: { colorScheme: scheme },
	},
	{
		capabilities: { messageReplies: ! params.has( 'legacy' ) },
		getOnboardingCompleted: async () => true,
		readLocalMediaFile: readThreadImage,
		getActiveAgentRuns: async () => [ ...runs.values() ],
		answerAgentQuestion: async ( runId, answers ) => {
			const run = runs.get( runId );
			if ( ! run ) return;
			const selectedLabel = answers[ draftDecision.question ];
			const session = connector.state.sessions.find( ( s ) => s.summary.id === run.sessionId )!;
			session.entries = session.entries.map( ( entry ) =>
				isStudioCustomEntryOfType( entry, 'studio.agent_question' ) &&
				entry.data?.question === draftDecision.question
					? { ...entry, data: { ...entry.data, selectedLabel } }
					: entry
			);
			if ( selectedLabel === STOPPED_WITHOUT_ANSWER ) return;
			run.pendingQuestions = undefined;
			void respond(
				run,
				selectedLabel === 'Approve'
					? 'The draft now says **Come in. Stay awhile.** The live homepage is unchanged.'
					: 'I left **The Bouclé Collection** in place.'
			);
		},
		interruptAgentRun: async ( runId ) => {
			const run = runs.get( runId );
			if ( ! run ) return;
			const session = connector.state.sessions.find( ( s ) => s.summary.id === run.sessionId )!;
			session.entries = [ ...session.entries, at( turnClosedEntry( 'interrupted' ) ) ];
			runs.delete( runId );
			connector.emit( 'onAgentEvent', {
				sessionId: run.sessionId,
				runId,
				event: { type: 'run.interrupted', timestamp: new Date().toISOString() },
			} );
		},
		continueSession: async ( sessionId, prompt, options ) => {
			const session = connector.state.sessions.find( ( s ) => s.summary.id === sessionId )!;
			const runId = crypto.randomUUID();
			const run: ActiveAgentRun = { runId, sessionId, startedAt: Date.now(), phase: 'running' };
			runs.set( runId, run );
			const text = options?.displayMessage ?? prompt;
			session.entries = [
				...session.entries,
				{
					...at( promptEntry( text ) ),
					id: crypto.randomUUID(),
					data: {
						text,
						source: 'prompt',
						reply: options?.reply,
						inputId: options?.turnId,
						attachments: buildChatAttachmentSummaries( options?.images, options?.files ),
						visualAnnotations: options?.visualAnnotations,
					},
				} as SessionEntry,
			];
			void respond(
				run,
				options?.reply || short
					? 'I’ll use that part as the reference.'
					: 'I’ll keep that in mind for the next draft.'
			);
			return { runId };
		},
	}
);

async function respond( { runId, sessionId }: ActiveAgentRun, text: string ) {
	const emit = ( event: AgentRunEvent[ 'event' ] ) =>
		connector.emit( 'onAgentEvent', { runId, sessionId, event } );
	const session = connector.state.sessions.find( ( s ) => s.summary.id === sessionId )!;
	const words = text.split( ' ' );
	for ( let i = 1; i <= words.length; i++ ) {
		await new Promise( ( resolve ) => setTimeout( resolve, i === 1 ? 550 : 85 ) );
		if ( ! runs.has( runId ) ) return;
		emit( {
			type: 'message',
			timestamp: new Date().toISOString(),
			message: {
				type: 'message_update',
				message: {
					role: 'assistant',
					content: [ { type: 'text', text: words.slice( 0, i ).join( ' ' ) } ],
				},
			},
		} as AgentRunEvent[ 'event' ] );
	}
	session.entries = [
		...session.entries,
		{ ...at( assistantTextEntry( text ) ), id: crypto.randomUUID() },
		{ ...at( turnClosedEntry( 'success' ) ), id: crypto.randomUUID() },
	];
	runs.delete( runId );
	const timestamp = new Date().toISOString();
	emit( { type: 'turn.completed', timestamp, sessionId, status: 'success' } );
	emit( { type: 'run.exited', timestamp, status: 'success', code: 0 } );
}

createRoot( document.getElementById( 'root' )! ).render(
	<App
		connector={ connector }
		queryClient={ new QueryClient() }
		history={ createMemoryHistory( { initialEntries: [ `/sessions/${ initialId }` ] } ) }
	/>
);
