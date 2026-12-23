import fs from 'fs';
import os from 'os';
import path from 'path';
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { SessionManager, type AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { getProviderServices } from '@studio/providers/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent } from '@studio/agent/node/agent';
import { getAgentEndFailure } from '@studio/agent/protocol/errors';
import {
	getLengthStopContinuation,
	getLengthStopError,
} from '@studio/agent/protocol/session-events';
import { createFakeHost } from '../../tests/fake-host';

const roots = vi.hoisted( () => ( { config: '' } ) );

vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('@studio/common/lib/well-known-paths') >();
	return {
		...actual,
		getConfigDirectory: () => roots.config,
		getAiPayloadsPath: () => path.join( roots.config, 'ai-payloads' ),
	};
} );

const faux = createFauxCore( { models: [ { id: 'fast', input: [ 'text' ] } ] } );

describe( 'a reply cut off by the output token limit', () => {
	let sitesRoot: string;

	beforeEach( () => {
		vi.stubEnv( 'WPCOM_AI_PROXY_BASE_URL', 'https://proxy.example.com' );
		sitesRoot = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-length-stop-' ) );
		roots.config = path.join( sitesRoot, 'config' );
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		fs.rmSync( sitesRoot, { recursive: true, force: true } );
	} );

	async function run( responses: Parameters< typeof faux.setResponses >[ 0 ] ) {
		faux.setResponses( responses );
		const ai = await getProviderServices( 'wpcom' ).ai!.model(
			{ token: 'wpcom-token' },
			'fast',
			{}
		);
		const events: AgentSessionEvent[] = [];
		const agent = createAgent( { host: createFakeHost( sitesRoot ) } );
		await agent.runTurn( {
			prompt: 'List the files.',
			session: SessionManager.inMemory( sitesRoot ),
			ai: { ...ai, stream: faux.streamSimple },
			onEvent: ( event ) => events.push( event ),
		} ).result;
		return events;
	}

	function finalEnd( events: AgentSessionEvent[] ) {
		return events
			.filter(
				( event ): event is Extract< AgentSessionEvent, { type: 'agent_end' } > =>
					event.type === 'agent_end' && ! event.willRetry
			)
			.at( -1 );
	}

	function assistantTexts( events: AgentSessionEvent[] ) {
		return events
			.filter(
				( event ): event is Extract< AgentSessionEvent, { type: 'message_end' } > =>
					event.type === 'message_end' && event.message.role === 'assistant'
			)
			.map( ( event ) =>
				event.message.role === 'assistant'
					? event.message.content
							.map( ( block ) => ( block.type === 'text' ? block.text : '' ) )
							.join( '' )
					: ''
			);
	}

	it( 'lets the model recover after a truncated Bash call', async () => {
		const events = await run( [
			fauxAssistantMessage( fauxToolCall( 'Bash', { command: 'ls' } ), { stopReason: 'length' } ),
			fauxAssistantMessage( 'Recovered.' ),
		] );

		expect( assistantTexts( events ) ).toContain( 'Recovered.' );
		expect( getAgentEndFailure( finalEnd( events )! ) ).toBeNull();
	} );

	it( 'asks the model to continue when the turn ends on a length stop', async () => {
		let continues = 0;
		const events = await run( [
			fauxAssistantMessage( fauxToolCall( 'Bash', { command: 'ls' } ), { stopReason: 'length' } ),
			fauxAssistantMessage( [], { stopReason: 'length' } ),
			( context ) => {
				continues += 1;
				expect( JSON.stringify( context.messages ) ).toContain( getLengthStopContinuation() );
				return fauxAssistantMessage( 'Split the work.' );
			},
		] );

		expect( continues ).toBe( 1 );
		expect( assistantTexts( events ) ).toContain( 'Split the work.' );
		expect( getAgentEndFailure( finalEnd( events )! ) ).toBeNull();
		expect(
			events.filter( ( event ) => event.type === 'agent_end' ).map( ( event ) => event.willRetry )
		).toEqual( [ true, false ] );
	} );

	it( 'ends with an error after two continues still hit the limit', async () => {
		const events = await run( [
			fauxAssistantMessage( [], { stopReason: 'length' } ),
			fauxAssistantMessage( [], { stopReason: 'length' } ),
			fauxAssistantMessage( [], { stopReason: 'length' } ),
		] );

		expect( getAgentEndFailure( finalEnd( events )! ) ).toEqual( {
			message: getLengthStopError(),
		} );
		expect(
			events.filter( ( event ) => event.type === 'agent_end' && event.willRetry )
		).toHaveLength( 2 );
	} );

	it( 'keeps going when the model recovers from each of several cut-off replies', async () => {
		const bash = ( stopReason: 'length' | 'toolUse' ) =>
			fauxAssistantMessage( fauxToolCall( 'Bash', { command: 'true' } ), { stopReason } );
		const events = await run( [
			bash( 'length' ),
			bash( 'toolUse' ),
			bash( 'length' ),
			bash( 'toolUse' ),
			bash( 'length' ),
			bash( 'toolUse' ),
			fauxAssistantMessage( 'All done.' ),
		] );

		expect( assistantTexts( events ) ).toContain( 'All done.' );
		expect( getAgentEndFailure( finalEnd( events )! ) ).toBeNull();
	} );

	it( 'stops a model that keeps emitting truncated Bash calls', async () => {
		let calls = 0;
		const truncated = () => {
			calls += 1;
			return fauxAssistantMessage( fauxToolCall( 'Bash', { command: 'ls' } ), {
				stopReason: 'length',
			} );
		};
		const events = await run( [ truncated, truncated, truncated, truncated, truncated ] );

		expect( calls ).toBe( 3 );
		expect( getAgentEndFailure( finalEnd( events )! ) ).toEqual( {
			message: getLengthStopError(),
		} );
	} );
} );
