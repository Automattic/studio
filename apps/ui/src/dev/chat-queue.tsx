import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { buildChatAttachmentSummaries } from '@studio/agent/protocol/chat-attachments';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { buildAnnotationSubmission } from '@/features/annotations';
import { AppProviders } from '@/app/app-providers';
import { useAgentRun } from '@/data/agent-runs/use-agent-run';
import { createAppRouter } from '@/router/router';
import { createInMemoryConnector, makeSession } from '@/test/in-memory-connector';
import {
	assistantTextEntry,
	modelChangeEntry,
	promptEntry,
	turnClosedEntry,
} from '@/test/session-entries';
import { sampleImage } from './chat-samples';
import type { AgentRunEvent, SessionEntry } from '@/data/core';

const params = new URLSearchParams( location.search );
const summary = makeSession( { id: 'queue-preview', title: 'A clearer homepage' } );
let activeRun: string | undefined = 'preview-run';
const startedAt = Date.now();
const atNow = ( entry: SessionEntry ): SessionEntry => ( {
	...entry,
	timestamp: new Date().toISOString(),
} );
const emit = ( runId: string, event: AgentRunEvent[ 'event' ] ) =>
	connector.emit( 'onAgentEvent', { sessionId: summary.id, runId, event } );
const connector = createInMemoryConnector(
	{
		preferences: {
			followUpBehavior: params.has( 'steer' ) ? 'steer' : 'queue',
			colorScheme: params.get( 'scheme' ) === 'dark' ? 'dark' : 'light',
		},
		sessions: [
			{
				summary,
				entries: [
					atNow( modelChangeEntry( 'balanced' ) ),
					...( params.has( 'long' )
						? Array.from( { length: 250 }, ( _, i ) => [
								promptEntry( 'Check section ' + i ),
								assistantTextEntry(
									'### Section ' +
										i +
										'\n\n' +
										'A **responsive** layout and a clear heading. '.repeat( 8 )
								),
								turnClosedEntry( 'success' ),
						  ] ).flat()
						: [] ),
					atNow( promptEntry( 'Make the homepage easier to scan.' ) ),
					atNow(
						assistantTextEntry( 'I’ll simplify the heading and navigation, then check the layout.' )
					),
					...( params.has( 'gallery' )
						? [
								{
									type: 'custom',
									customType: 'studio.chat_artifact',
									id: 'screens',
									data: {
										version: 1,
										id: 'homepage',
										widgets: [ 'Desktop', 'Mobile' ].map( ( label ) => ( {
											type: 'media',
											widgetProps: {
												mediaKind: 'image',
												alt: label + ' homepage',
												source: { type: 'local', path: '/shots/' + label.toLowerCase() + '.png' },
											},
										} ) ),
									},
								} as SessionEntry,
						  ]
						: [] ),
				],
			},
		],
	},
	{
		capabilities: { messageReplies: true },
		readLocalMediaFile: async ( path ) => {
			const img = new Image();
			img.src = 'data:image/svg+xml,' + encodeURIComponent( sampleImage( path ) );
			await img.decode();
			const canvas = document.createElement( 'canvas' );
			canvas.width = path.includes( 'mobile' ) ? 390 : 960;
			canvas.height = 700;
			canvas.getContext( '2d' )!.drawImage( img, 0, 0, canvas.width, canvas.height );
			const blob = await new Promise< Blob >( ( resolve ) =>
				canvas.toBlob( ( result ) => resolve( result! ) )
			);
			return { name: path, mimeType: 'image/png', data: await blob.arrayBuffer() };
		},
		getActiveAgentRuns: async () =>
			activeRun ? [ { sessionId: summary.id, runId: activeRun, startedAt, phase: 'running' } ] : [],
		getOnboardingCompleted: async () => true,
		interruptAgentRun: async ( runId ) => {
			activeRun = undefined;
			emit( runId, { type: 'run.interrupted', timestamp: new Date().toISOString() } );
			emit( runId, {
				type: 'run.exited',
				timestamp: new Date().toISOString(),
				status: 'success',
				code: 0,
			} );
		},
		steerAgentRun: params.has( 'legacy' )
			? undefined
			: async ( runId, id, payload ) => {
					await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
					if ( runId !== activeRun ) return false;
					const prompt = {
						source: 'steer' as const,
						text: payload.displayMessage ?? payload.prompt,
						inputId: id,
						reply: payload.reply,
						attachments: buildChatAttachmentSummaries( payload.images, payload.files ),
						visualAnnotations: payload.visualAnnotations,
					};
					appendEntries( {
						...atNow( promptEntry( prompt.text ) ),
						data: prompt,
					} as SessionEntry );
					emit( runId, {
						type: 'steer.result',
						timestamp: new Date().toISOString(),
						id,
						delivered: true,
						prompt,
					} );
					return true;
			  },
		continueSession: async ( _sessionId, prompt, options ) => {
			if ( params.has( 'error' ) )
				throw new Error( 'The connection was interrupted. Your message is still queued.' );
			const runId = crypto.randomUUID();
			activeRun = runId;
			appendEntries( {
				...atNow( promptEntry( options?.displayMessage ?? prompt ) ),
				data: {
					source: 'prompt',
					text: options?.displayMessage ?? prompt,
					inputId: options?.turnId,
					reply: options?.reply,
					attachments: buildChatAttachmentSummaries( options?.images, options?.files ),
					visualAnnotations: options?.visualAnnotations,
				},
			} as SessionEntry );
			setTimeout( () => {
				appendEntries(
					atNow( assistantTextEntry( 'I’ll use that direction.' ) ),
					atNow( turnClosedEntry( 'success' ) )
				);
				activeRun = undefined;
				emit( runId, {
					type: 'run.exited',
					timestamp: new Date().toISOString(),
					status: 'success',
					code: 0,
				} );
			}, 2000 );
			return { runId };
		},
	}
);

function appendEntries( ...entries: SessionEntry[] ) {
	const session = connector.state.sessions[ 0 ];
	connector.state.sessions[ 0 ] = { ...session, entries: [ ...session.entries, ...entries ] };
}

function SeedQueue() {
	const run = useAgentRun( summary.id );
	const seeded = useRef( false );
	useEffect( () => {
		if ( ! run.hasActiveRun || seeded.current ) return;
		seeded.current = true;
		if ( params.has( 'gallery' ) ) return;
		void ( async () => {
			const image = new Image();
			image.src = `data:image/svg+xml,${ encodeURIComponent( sampleImage( 'desktop' ) ) }`;
			await image.decode();
			const canvas = document.createElement( 'canvas' );
			canvas.width = 240;
			canvas.height = 150;
			canvas.getContext( '2d' )!.drawImage( image, 0, 0, 240, 150 );
			const annotated = buildAnnotationSubmission(
				'',
				{
					files: [],
					images: [
						{
							id: 'heading',
							name: 'Homepage.png',
							mimeType: 'image/png',
							size: 5000,
							dataBase64: canvas.toDataURL( 'image/png' ).split( ',' )[ 1 ],
						},
					],
				},
				[
					{
						id: 'heading-note',
						number: 1,
						comment: 'Make the heading shorter.',
						images: [ { id: 'heading' } ],
					},
					{
						id: 'navigation-note',
						number: 2,
						comment: 'Keep the navigation on one line.',
						images: [],
					},
				]
			);
			await run.sendMessage( annotated.prompt, annotated.options );
			await run.sendMessage( 'Use sentence case for buttons.' );
			await run.sendMessage( 'Keep the footer concise.' );
			if ( params.has( 'paused' ) ) await run.interrupt();
		} )();
	}, [ run ] );
	return null;
}

const queryClient = new QueryClient();
const router = createAppRouter(
	{ connector, queryClient },
	createMemoryHistory( { initialEntries: [ `/sessions/${ summary.id }` ] } )
);
const root = createRoot( document.getElementById( 'root' )! );
import.meta.hot?.dispose( () => root.unmount() );
root.render(
	<AppProviders connector={ connector } queryClient={ queryClient }>
		<RouterProvider router={ router } />
		<SeedQueue />
	</AppProviders>
);
