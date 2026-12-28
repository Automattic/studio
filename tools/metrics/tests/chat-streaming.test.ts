import { randomUUID } from 'crypto';
import { test, expect } from '@playwright/test';
import { E2ESession } from '../../../apps/studio/e2e/e2e-helpers';
import { seedWorkspace } from '../workspace';

// Work that every update repeats for each site only shows in a large workspace.
const SITE_COUNT = 80;
const REPLIES = 15;
const UPDATES_PER_REPLY = 4;
const UPDATE_INTERVAL_MS = 100;
const REPLY = [
	'### Reply',
	'The **home page** now has a wider hero, and the menu keeps its `three` links.',
	'- The layout fits a phone\n- The colors follow the theme',
	'Reload the page to see it.',
];

test.describe( 'Chat Streaming Metrics', () => {
	const session = new E2ESession();
	let chatStreaming: number | undefined;
	let sessionId: string;

	test.beforeAll( async () => {
		const { sites, chatIds } = seedWorkspace( session, { siteCount: SITE_COUNT, chatsPerSite: 1 } );
		sessionId = chatIds[ 0 ];
		await session.launch( {}, { appData: { sites } } );
	} );

	// eslint-disable-next-line no-empty-pattern
	test.afterAll( async ( {}, testInfo ) => {
		await testInfo.attach( 'results', {
			body: JSON.stringify( { chatStreaming }, null, 2 ),
			contentType: 'application/json',
		} );

		await session.cleanup();
		setTimeout( () => process.exit( 0 ), 1000 );
	} );

	test( 'measure showing replies as they arrive', async () => {
		const page = session.mainWindow;
		// The baseline build shows chats only to people signed in to WordPress.com.
		await session.electronApp.evaluate( ( { ipcMain } ) => {
			ipcMain.removeHandler( 'getAuthenticationToken' );
			ipcMain.handle( 'getAuthenticationToken', () => ( {
				id: 1,
				email: 'sample@example.com',
				displayName: 'Sample person',
			} ) );
		} );
		// Starts the app on the chat. Without one it opens a site of its own once its sites are
		// listed, which would replace a chat opened in the meantime.
		await Promise.all( [
			page.waitForEvent( 'load' ),
			page.evaluate( ( id ) => {
				location.hash = `#/sessions/${ id }`;
				location.reload();
			}, sessionId ),
		] );
		await expect( page.getByText( 'The page is updated.' ) ).toBeVisible();

		// The events an agent's run sends to the window, without the agent.
		const runId = randomUUID();
		const send = ( event: Record< string, unknown > ) =>
			session.electronApp.evaluate(
				( { BrowserWindow }, payload ) => {
					const window = BrowserWindow.getAllWindows().find( ( candidate ) =>
						candidate.isVisible()
					);
					window?.webContents.send( 'ai-agent-event', payload );
				},
				{ runId, sessionId, event: { timestamp: new Date().toISOString(), ...event } }
			);
		const sendReplies = async ( name: string, replies: number ) => {
			for ( let reply = 1; reply <= replies; reply++ ) {
				for ( let update = 1; update <= UPDATES_PER_REPLY; update++ ) {
					const text = REPLY.slice( 0, update )
						.join( '\n\n' )
						.replace( 'Reply', `${ name } ${ reply }` );
					// Builds that don't stream replies ignore the updates and show the finished message.
					await send( {
						type: 'message',
						message: {
							type: update < UPDATES_PER_REPLY ? 'message_update' : 'message_end',
							message: {
								role: 'assistant',
								content: [ { type: 'text', text } ],
								timestamp: Date.now(),
							},
						},
					} );
					await page.waitForTimeout( UPDATE_INTERVAL_MS );
				}
			}
			await expect(
				page.getByRole( 'heading', { name: `${ name } ${ replies }`, exact: true } )
			).toBeVisible();
		};

		await send( { type: 'run.started' } );
		// Lets the launch and the first replies settle before measuring.
		await sendReplies( 'Warm-up', 3 );
		await page.waitForTimeout( 3000 );

		const devtools = await page.context().newCDPSession( page );
		await devtools.send( 'Performance.enable' );
		const getBusyMs = async () => {
			const { metrics } = await devtools.send( 'Performance.getMetrics' );
			return metrics.find( ( { name } ) => name === 'TaskDuration' )!.value * 1000;
		};
		const busyBefore = await getBusyMs();
		await sendReplies( 'Reply', REPLIES );
		chatStreaming = Math.round(
			( ( await getBusyMs() ) - busyBefore ) / ( REPLIES * UPDATES_PER_REPLY )
		);
	} );
} );
