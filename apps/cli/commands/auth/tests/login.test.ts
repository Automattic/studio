import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { input } from '@inquirer/prompts';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { updateConfig } from '@studio/common/lib/config/store';
import { writeProviderConfig } from '@studio/common/lib/provider-config';
import nock from 'nock';
import { vi } from 'vitest';
import { openBrowser } from 'cli/lib/browser';
import { getAppLocale } from 'cli/lib/i18n';
import { LoggerError } from 'cli/logger';
import {
	mockReportStart,
	mockReportSuccess,
	mockReportError,
	mockReportProgress,
	mockReportWarning,
	mockReportKeyValuePair,
} from 'cli/tests/test-utils';
import { runCommand } from '../login';

vi.mock( '@inquirer/prompts' );
vi.mock( '@studio/common/lib/provider-config', { spy: true } );
vi.mock( 'cli/lib/browser' );
vi.mock( 'cli/lib/daemon-client', () => ( {
	emitCliEvent: vi.fn(),
} ) );
vi.mock( 'cli/lib/i18n' );
vi.mock( 'cli/logger', () => ( {
	Logger: class {
		reportStart = mockReportStart;
		reportSuccess = mockReportSuccess;
		reportError = mockReportError;
		reportProgress = mockReportProgress;
		reportWarning = mockReportWarning;
		reportKeyValuePair = mockReportKeyValuePair;
		spinner = {};
		currentAction = null;
	},
	LoggerError: class LoggerError extends Error {},
} ) );

async function withTerminal( isTTY: boolean, run: () => Promise< void > ) {
	const streams = [ process.stdin, process.stdout ];
	const descriptors = streams.map( ( stream ) =>
		Object.getOwnPropertyDescriptor( stream, 'isTTY' )
	);
	try {
		for ( const stream of streams )
			Object.defineProperty( stream, 'isTTY', { value: isTTY, configurable: true } );
		await run();
	} finally {
		streams.forEach( ( stream, index ) => {
			if ( descriptors[ index ] ) Object.defineProperty( stream, 'isTTY', descriptors[ index ]! );
			else Reflect.deleteProperty( stream, 'isTTY' );
		} );
	}
}

// The browser coming back from WordPress.com: the callback page posts the token from the fragment.
function postFromBrowser( authUrl: string, fields: Record< string, string | null > ) {
	const url = new URL( authUrl );
	const redirect = new URL( url.searchParams.get( 'redirect_uri' )! );
	const body = JSON.stringify( { auth_attempt_id: url.searchParams.get( 'state' ), ...fields } );
	return new Promise< number >( ( resolve, reject ) => {
		const request = http.request(
			{
				host: '127.0.0.1',
				port: redirect.port,
				path: '/api/auth/login',
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Origin: `http://localhost:${ redirect.port }`,
					Host: `localhost:${ redirect.port }`,
				},
			},
			( response ) => {
				response.resume();
				resolve( response.statusCode ?? 0 );
			}
		);
		request.on( 'error', reject );
		request.end( body );
	} );
}

// A prompt nobody answers, which ends when the login stops waiting for it.
function waitForAbort( _config: unknown, context?: { signal?: AbortSignal } ) {
	return new Promise< string >( ( _resolve, reject ) => {
		context?.signal?.addEventListener( 'abort', () => {
			const error = new Error( 'aborted' );
			error.name = 'AbortPromptError';
			reject( error );
		} );
	} );
}

describe( 'Auth Login Command', () => {
	const streams = [ process.stdin, process.stdout ];
	const descriptors = streams.map( ( stream ) =>
		Object.getOwnPropertyDescriptor( stream, 'isTTY' )
	);
	const mockAccessToken = 'mock-access-token-12345';
	const mockUserData = {
		ID: 12345,
		email: 'test@example.com',
		display_name: 'Test User',
	};
	// WordPress.com's `/me`, which checks the pasted token.
	const me = vi.fn();
	let directory: string;
	const authUrl = () => vi.mocked( openBrowser ).mock.calls[ 0 ][ 0 ];
	const signIn = () =>
		updateConfig( ( { providers } ) => {
			providers.configs.wpcom = {
				token: 'existing-token',
				expiresAt: Date.now() + 1209600000,
				user: { id: 999, email: 'existing@example.com', displayName: 'Existing User' },
			};
		} );

	beforeAll( () => nock.enableNetConnect( /^127\.0\.0\.1:/ ) );

	beforeEach( async () => {
		vi.clearAllMocks();
		for ( const stream of streams ) {
			Object.defineProperty( stream, 'isTTY', { value: true, configurable: true } );
		}
		vi.mocked( writeProviderConfig ).mockReset();
		directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-login-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', directory );

		vi.mocked( getAppLocale ).mockResolvedValue( 'en' );
		me.mockResolvedValue( { ok: true, json: async () => mockUserData } );
		vi.stubGlobal( 'fetch', me );
		vi.mocked( openBrowser ).mockResolvedValue( undefined );
		vi.mocked( input ).mockResolvedValue( mockAccessToken );
	} );

	afterEach( async () => {
		streams.forEach( ( stream, index ) => {
			if ( descriptors[ index ] ) Object.defineProperty( stream, 'isTTY', descriptors[ index ]! );
			else Reflect.deleteProperty( stream, 'isTTY' );
		} );
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		await fs.rm( directory, { force: true, recursive: true } );
	} );

	it.each( [ true, false ] )(
		'skips login if already authenticated with terminal=%s',
		async ( isTTY ) => {
			await signIn();
			await withTerminal( isTTY, runCommand );

			expect( openBrowser ).not.toHaveBeenCalled();
			expect( input ).not.toHaveBeenCalled();
			expect( mockReportSuccess ).toHaveBeenCalled();
			expect( mockReportError ).not.toHaveBeenCalled();
		}
	);

	it.each( [ 'stdin', 'stdout' ] as const )(
		'finishes in the browser when %s is not a terminal',
		async ( stream ) => {
			Object.defineProperty( process[ stream ], 'isTTY', { value: false, configurable: true } );
			vi.mocked( openBrowser ).mockImplementation( async ( url ) => {
				void postFromBrowser( url, { token: mockAccessToken } );
			} );

			await runCommand();

			expect( input ).not.toHaveBeenCalled();
			expect( mockReportSuccess ).toHaveBeenCalled();
			expect( ( await readAuthToken() )?.accessToken ).toBe( mockAccessToken );
		}
	);

	it( 'finishes when the browser sends the token back, without a paste', async () => {
		vi.mocked( input ).mockImplementation( waitForAbort as never );
		let status: Promise< number > | undefined;
		vi.mocked( openBrowser ).mockImplementation( async ( url ) => {
			status = postFromBrowser( url, { token: mockAccessToken } );
		} );

		await runCommand();

		const url = new URL( authUrl() );
		expect( url.searchParams.get( 'redirect_uri' ) ).toBe( 'http://localhost:8081/auth/callback' );
		expect( url.searchParams.get( 'state' ) ).toEqual( expect.any( String ) );
		expect( await status ).toBe( 204 );
		expect( mockReportSuccess ).toHaveBeenCalled();
		expect( mockReportError ).not.toHaveBeenCalled();
		expect( ( await readAuthToken() )?.accessToken ).toBe( mockAccessToken );
	} );

	it( 'ignores a token sent back for another attempt', async () => {
		vi.mocked( input ).mockImplementation( waitForAbort as never );
		let status: Promise< number > | undefined;
		vi.mocked( openBrowser ).mockImplementation( async ( url ) => {
			status = postFromBrowser( url, { token: 'stolen', auth_attempt_id: 'other' } ).then(
				async ( code ) => {
					await postFromBrowser( url, { token: mockAccessToken } );
					return code;
				}
			);
		} );

		await runCommand();

		expect( await status ).toBe( 400 );
		expect( ( await readAuthToken() )?.accessToken ).toBe( mockAccessToken );
	} );

	it( 'reports an error when access is not approved in the browser', async () => {
		vi.mocked( input ).mockImplementation( waitForAbort as never );
		vi.mocked( openBrowser ).mockImplementation( async ( url ) => {
			void postFromBrowser( url, { token: null, error: 'access_denied' } );
		} );

		await runCommand();

		expect( mockReportError ).toHaveBeenCalledWith(
			expect.objectContaining( { message: 'Access was not approved in the browser.' } )
		);
		expect( await readAuthToken() ).toBeNull();
	} );

	it( 'falls back to pasting a token when the port is in use', async () => {
		const busy = http.createServer();
		await new Promise< void >( ( resolve ) => busy.listen( 8081, '127.0.0.1', resolve ) );
		vi.spyOn( console, 'log' ).mockImplementation( () => undefined );
		try {
			await runCommand();
		} finally {
			busy.close();
		}

		expect( new URL( authUrl() ).searchParams.get( 'redirect_uri' ) ).toBe(
			'https://developer.wordpress.com/copy-oauth-token'
		);
		expect( input ).toHaveBeenCalledWith(
			{ message: 'Authentication token:' },
			{ signal: expect.any( AbortSignal ) }
		);
		expect( ( await readAuthToken() )?.accessToken ).toBe( mockAccessToken );
	} );

	it( 'accepts the address the browser landed on, pasted from another device', async () => {
		vi.mocked( input ).mockImplementation( async () => {
			const redirect = new URL( authUrl() ).searchParams.get( 'redirect_uri' );
			return `${ redirect }#access_token=${ mockAccessToken }&expires_in=1209600&token_type=bearer`;
		} );

		await runCommand();

		expect( ( await readAuthToken() )?.accessToken ).toBe( mockAccessToken );
	} );

	it( 'should complete the login process successfully', async () => {
		await runCommand();

		const url = new URL( authUrl() );
		expect( url.searchParams.get( 'locale' ) ).toBe( 'en' );
		expect( input ).toHaveBeenCalledWith(
			{ message: 'Address or token:' },
			{ signal: expect.any( AbortSignal ) }
		);
		expect( me ).toHaveBeenCalledWith( expect.stringContaining( '/rest/v1.1/me' ), {
			headers: { Authorization: `Bearer ${ mockAccessToken }` },
		} );
		expect( await readAuthToken() ).toEqual( {
			accessToken: mockAccessToken,
			id: mockUserData.ID,
			email: mockUserData.email,
			displayName: mockUserData.display_name,
			expiresIn: expect.any( Number ),
			expirationTime: expect.any( Number ),
		} );
	} );

	it( 'should handle browser open failure', async () => {
		const browserError = new LoggerError( 'Failed to open browser' );
		vi.mocked( openBrowser ).mockRejectedValue( browserError );

		await runCommand();

		expect( input ).toHaveBeenCalled();
	} );

	it( 'should handle API error when fetching user info', async () => {
		me.mockRejectedValue( new Error( 'Failed to fetch user info' ) );

		await runCommand();

		expect( mockReportError ).toHaveBeenCalled();
		expect( mockReportError ).toHaveBeenCalledWith( expect.any( LoggerError ) );
		expect( me ).toHaveBeenCalled();
	} );

	it( 'should report error if storing the token fails', async () => {
		vi.mocked( writeProviderConfig ).mockRejectedValue( new Error( 'Failed to save' ) );

		await runCommand();

		expect( mockReportError ).toHaveBeenCalled();
		expect( mockReportError ).toHaveBeenCalledWith( expect.any( LoggerError ) );
	} );

	it( 'should print the URL even when the browser opens', async () => {
		const logSpy = vi.spyOn( console, 'log' ).mockImplementation( () => undefined );

		await runCommand();

		expect( logSpy ).toHaveBeenCalledWith( authUrl() );

		logSpy.mockRestore();
	} );

	it( 'should use provided locale', async () => {
		vi.mocked( getAppLocale ).mockResolvedValue( 'fr' );

		await runCommand();

		expect( new URL( authUrl() ).searchParams.get( 'locale' ) ).toBe( 'fr' );
	} );
} );
