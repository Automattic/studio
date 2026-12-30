import { createTurnStatsTracker } from '@studio/agent/node/turn-stats';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';

function toolEnd( toolName: string, isError = false ): AgentSessionEvent {
	return {
		type: 'tool_execution_end',
		toolCallId: `${ toolName }-id`,
		toolName,
		result: { content: [ { type: 'text', text: 'secret output /Users/me/site' } ] },
		isError,
	} as AgentSessionEvent;
}

function assistantEnd( input: number, output: number ): AgentSessionEvent {
	return {
		type: 'message_end',
		message: {
			role: 'assistant',
			content: [ { type: 'text', text: 'Done! I fixed it.' } ],
			stopReason: 'stop',
			timestamp: 0,
			usage: {
				input,
				output,
				cacheRead: 10,
				cacheWrite: 5,
				totalTokens: input + output + 15,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		},
	} as unknown as AgentSessionEvent;
}

const STUDIO_TOOLS = new Set( [ 'Bash', 'Edit', 'Read', 'Write', 'wp_cli', 'take_screenshot' ] );
const hasTool = ( name: string ) => STUDIO_TOOLS.has( name );

describe( 'createTurnStatsTracker', () => {
	it( 'never carries free text into a prop', () => {
		const tracker = createTurnStatsTracker();
		tracker.handleEvent( assistantEnd( 1, 1 ) );
		tracker.handleEvent( toolEnd( 'wp_cli', true ) );
		tracker.handleEvent( toolEnd( 'read_secret_acme_file', true ) );
		const props = tracker.getProps( {
			outcome: 'error',
			failure: new Error( 'Could not write /Users/me/Studio/acme-shop/wp-config.php' ),
			site: {},
			hasTool,
		} );
		expect( props.failed_tools ).toBe( 'unknown,wp_cli' );
		const serialized = JSON.stringify( Object.values( props ) );
		expect( serialized ).not.toMatch( /Users|acme|secret|wp-config|Done|output/ );
		for ( const value of Object.values( props ) ) {
			expect( [ 'number', 'boolean', 'string' ] ).toContain( typeof value );
		}
	} );
} );
