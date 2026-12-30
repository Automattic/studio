import { App } from '@modelcontextprotocol/ext-apps';
import type { HostState, LocalSite, ToolResult, UserMessage, WpcomAccount } from './types';

// What the page asks of the host that frames it, and through it of the `studio mcp` tools,
// over the MCP Apps protocol.
const LOAD_FAILED = 'Your sites could not load. Try again.';

type JsonRecord = Record< string, unknown >;

const record = ( value: unknown ): JsonRecord =>
	value && typeof value === 'object' && ! Array.isArray( value ) ? ( value as JsonRecord ) : {};
const owns = ( value: unknown, key: string ) =>
	Object.prototype.hasOwnProperty.call( record( value ), key );
const text = ( value: unknown ) => ( typeof value === 'string' ? value : '' );

// Some hosts (Codex) pass tool results wrapped as JSON text.
function unwrap( value: unknown ): ToolResult {
	const payload = record( value );
	if ( owns( payload, '_meta' ) || payload.isError ) {
		return payload as ToolResult;
	}
	for ( const block of Array.isArray( payload.content ) ? payload.content : [] ) {
		if ( block?.type === 'text' ) {
			try {
				const inner = record( JSON.parse( block.text ) );
				if ( Array.isArray( inner.content ) ) {
					return unwrap( inner );
				}
			} catch {
				// Plain text, not a wrapped result.
			}
		}
	}
	return payload as ToolResult;
}

// The server hands the page its data in the results' `_meta`, which hosts keep
// out of the model's context.
const metaOf = ( value: unknown ): JsonRecord => {
	const result = unwrap( value );
	if ( result.isError ) {
		throw new Error( LOAD_FAILED );
	}
	return record( result._meta );
};

function localSitesFrom( value: unknown ): LocalSite[] {
	const { localSites } = metaOf( value );
	if ( ! Array.isArray( localSites ) ) {
		throw new Error( LOAD_FAILED );
	}
	return localSites.filter( ( site ) => text( record( site ).id ) );
}

const app = new App(
	{ name: 'WordPress', version: '1.0.0' },
	{ availableDisplayModes: [ 'inline', 'fullscreen' ] },
	// The page reports its own height (`useAutoResize`).
	{ autoResize: false }
);
const hostListeners = new Set< () => void >();
const resultListeners = new Set< ( read: () => LocalSite[] ) => void >();
let state: HostState = { status: 'starting', capabilities: {}, context: {} };
let captures: Promise< unknown > = Promise.resolve();
let lastResult: ( () => LocalSite[] ) | undefined;

const setState = ( update: Partial< HostState > ) => {
	state = { ...state, ...update };
	hostListeners.forEach( ( listener ) => listener() );
};

const callTool = ( name: string, args: JsonRecord = {}, timeout?: number ) =>
	app.callServerTool( { name, arguments: args }, { timeout } );

app.onhostcontextchanged = ( context ) =>
	setState( { context: { ...state.context, ...record( context ) } } );
app.ontoolresult = ( result ) => {
	const read = () => localSitesFrom( result );
	lastResult = read;
	resultListeners.forEach( ( listener ) => listener( read ) );
};
app.onteardown = () => ( {} );

// Connects to the host that frames the page, unless given another transport.
export async function initialize( transport?: Parameters< App[ 'connect' ] >[ 0 ] ) {
	try {
		await app.connect( transport );
		setState( {
			status: 'ready',
			capabilities: record( app.getHostCapabilities() ),
			context: { ...state.context, ...record( app.getHostContext() ) },
		} );
	} catch {
		setState( { status: 'failed' } );
	}
}

export const getHostState = () => state;

export function subscribeHostState( listener: () => void ) {
	hostListeners.add( listener );
	return () => {
		hostListeners.delete( listener );
	};
}

// The tool result that opened the page carries the sites too.
export function onLocalSitesResult( listener: ( read: () => LocalSite[] ) => void ) {
	resultListeners.add( listener );
	if ( lastResult ) {
		listener( lastResult );
	}
	return () => {
		resultListeners.delete( listener );
	};
}

export async function readLocalSites() {
	return localSitesFrom( await callTool( 'open_wordpress' ) );
}

export async function readWpcomSites(): Promise< WpcomAccount > {
	const account = record( metaOf( await callTool( 'read_wpcom_sites' ) ).wpcom );
	return {
		signedIn: account.signedIn === true,
		sites: Array.isArray( account.sites ) ? account.sites : [],
		error: text( account.error ),
	};
}

export async function readLoginUrl( journeyId: string ) {
	const meta = metaOf( await callTool( 'wpcom_login', { journeyId } ) );
	return { url: text( meta.url ), attemptId: text( meta.authAttemptId ) || undefined };
}

export async function logIn( args: {
	token: string;
	attemptId?: string;
	journeyId: string;
	retry: boolean;
} ) {
	const result = unwrap( await callTool( 'wpcom_login', args ) );
	if ( result.isError ) {
		throw new Error( text( result.content?.[ 0 ]?.text ) || 'That token did not work. Try again.' );
	}
}

export async function recordLoginEvent( args: {
	event: 'prompt_viewed' | 'launch_failed';
	journeyId?: string;
	attemptId?: string;
} ) {
	await callTool( 'wpcom_login_event', args );
}

export async function waitForSiteChanges( since?: number ) {
	// The server answers within a minute even when nothing changes.
	const result = await callTool(
		'wait_for_site_changes',
		since === undefined ? {} : { since },
		90000
	);
	return Number( metaOf( result ).revision ) || 0;
}

export function readSitePreview( siteId: string ): Promise< string | null > {
	// Studio captures one preview at a time.
	const capture = captures.then( () => callTool( 'read_site_preview', { siteId }, 120000 ) );
	captures = capture.catch( () => undefined );
	return capture.then( ( result ) => {
		const image = text( metaOf( result ).image );
		return image.startsWith( 'data:image/' ) ? image : null;
	} );
}

export async function setSiteRunning( sitePath: string, running: boolean ) {
	const result = unwrap(
		await callTool( running ? 'site_start' : 'site_stop', { nameOrPath: sitePath }, 180000 )
	);
	if ( result.isError ) {
		throw new Error( running ? 'The site could not start.' : 'The site could not stop.' );
	}
}

export async function sendMessage( message: UserMessage ) {
	await app.sendMessage( {
		role: 'user',
		content: [ { type: 'text', text: message.text } ],
		...( message.openaiTarget ? { _meta: { 'openai/message': message.openaiTarget } } : {} ),
	} );
}

export async function updateModelContext( content: string, title: string ) {
	await app.updateModelContext( {
		content: [ { type: 'text', text: content, _meta: { 'openai/title': title } } ],
	} );
}

export async function openLink( url: string ) {
	const opened = await app.openLink( { url } ).catch( () => ( { isError: true } ) );
	if ( opened.isError ) {
		window.open( url, '_blank', 'noopener' );
	}
}

export function notifySize( height: number ) {
	void app.sendSizeChanged( { width: window.innerWidth, height } );
}
