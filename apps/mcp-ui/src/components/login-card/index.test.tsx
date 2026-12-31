import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initialize } from '@/data/bridge';
import { LoginCard } from './index';

interface Request {
	id?: number;
	method: string;
	params?: { name?: string; arguments?: Record< string, unknown > };
}
const requests: Request[] = [];
let failToken: boolean;
let failLink: boolean;
let connected = false;

beforeEach( async () => {
	requests.length = 0;
	failToken = false;
	failLink = false;
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			observe() {}
			disconnect() {}
		}
	);
	vi.spyOn( window, 'postMessage' ).mockImplementation( ( request: Request ) => {
		requests.push( request );
		if ( request.id === undefined ) return;
		const args = request.params?.arguments;
		const result =
			request.method === 'ui/initialize'
				? {
						protocolVersion: '2026-01-26',
						hostInfo: { name: 'test-host', version: '1.0.0' },
						hostCapabilities: {},
						hostContext: {},
				  }
				: args?.token
				? failToken
					? { isError: true, content: [ { type: 'text', text: 'That token did not work.' } ] }
					: { content: [] }
				: {
						_meta: { url: 'https://example.com/authorize', authAttemptId: 'opaque-attempt' },
						content: [],
				  };
		queueMicrotask( () =>
			window.dispatchEvent(
				new MessageEvent( 'message', {
					source: window,
					data: {
						jsonrpc: '2.0',
						id: request.id,
						...( failLink && request.method === 'ui/open-link'
							? { error: { code: -32000, message: 'Link unavailable' } }
							: { result } ),
					},
				} )
			)
		);
	} );
	// The page connects to its host once.
	if ( ! connected ) {
		await initialize();
		connected = true;
	}
	requests.length = 0;
} );

afterEach( () => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
} );

function mount() {
	return render(
		<StrictMode>
			<QueryClientProvider
				client={ new QueryClient( { defaultOptions: { mutations: { retry: false } } } ) }
			>
				<LoginCard />
			</QueryClientProvider>
		</StrictMode>
	);
}

const calls = ( name: string ) =>
	requests
		.filter( ( request ) => request.params?.name === name )
		.map( ( request ) => request.params?.arguments );
it( 'opens the sign-in link without the attempt ID and connects with the pasted token', async () => {
	mount();
	fireEvent.click( screen.getByRole( 'button', { name: 'Log in' } ) );
	await screen.findByLabelText( 'WordPress.com token' );
	expect( requests.find( ( request ) => request.method === 'ui/open-link' )?.params ).toEqual( {
		url: 'https://example.com/authorize',
	} );
	fireEvent.change( screen.getByLabelText( 'WordPress.com token' ), {
		target: { value: 'private-token' },
	} );
	fireEvent.click( screen.getByRole( 'button', { name: 'Connect' } ) );
	await waitFor( () => expect( calls( 'wpcom_login' ) ).toHaveLength( 2 ) );
	expect( calls( 'wpcom_login' )[ 1 ] ).toMatchObject( {
		token: 'private-token',
		attemptId: 'opaque-attempt',
	} );
} );

it( 'shows a rejected token and connects with the next one', async () => {
	mount();
	fireEvent.click( screen.getByRole( 'button', { name: 'Log in' } ) );
	const input = await screen.findByLabelText( 'WordPress.com token' );
	failToken = true;
	fireEvent.change( input, { target: { value: 'bad-token' } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Connect' } ) );
	await screen.findByText( 'That token did not work.' );
	failToken = false;
	fireEvent.change( input, { target: { value: 'good-token' } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Connect' } ) );
	await waitFor( () => expect( calls( 'wpcom_login' ) ).toHaveLength( 3 ) );
	expect( calls( 'wpcom_login' )[ 2 ] ).toMatchObject( { token: 'good-token' } );
} );

it( 'shows the error when both the host and the browser fallback fail to open the link', async () => {
	failLink = true;
	vi.spyOn( window, 'open' ).mockImplementation( () => {
		throw new Error( 'Browser unavailable' );
	} );
	mount();
	fireEvent.click( screen.getByRole( 'button', { name: 'Log in' } ) );
	await screen.findByText( 'Browser unavailable' );
} );
