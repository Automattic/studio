import { fromBase64, toBase64 } from '@studio/agent/browser';
import { summarizeAiSessionEntries } from '@studio/agent/protocol/sessions/summarize-entries';
import { expectedError } from './error-reporting';
import { service, ServiceError } from './service';
import { kvDelete, kvGet, kvRange, kvSet, kvUpdate } from './store';
import type {
	StudioCustomEntryDataMap,
	StudioCustomEntryType,
} from '@studio/agent/protocol/sessions/entry-types';
import type {
	AiSessionMetadata,
	AiSessionSummary,
	LoadedAiSession,
} from '@studio/agent/protocol/sessions/types';

const CHAT_PREFIX = 'chat:';
// A part of an entry, as base64 text, and what one request carries of them: both fit a call to
// the service's database with room for the rest of the request.
const PART_CHARS = 30_000;
const REQUEST_CHARS = 36_000;
const LEASE_SECONDS = 90;
// Images this large leave the entry for the service's image store.
const INLINE_IMAGE_CHARS = 2048;

// The remote site a chat works on, by its `<provider>:<id>`.
export interface ChatSite {
	id: string;
	name: string;
	url: string;
}

interface Lease {
	holder: string;
	expiresAt: number;
}

// A chat's own record in this browser. Its entries, the ones the Node agent writes to its session
// files, are stored one per key, so appending one never rewrites the others.
interface ChatRecord {
	id: string;
	createdAt: string;
	metadata: AiSessionMetadata;
	site?: ChatSite;
	entryCount: number;
	lastEntryId: string | null;
	// How many entries the service has, and whether its row for the chat is behind this one.
	synced: number;
	dirty?: boolean;
	// How many entries the service is known to have, when it has more than are here.
	remoteCount?: number;
	// The runner another browser has on the chat.
	lease?: Lease;
	// The entries' summary, cleared by each append and refilled when next read.
	summary?: AiSessionSummary;
	// The service's summary, shown until the entries are here.
	remoteSummary?: AiSessionSummary;
}

// What the service keeps of a chat next to its entries, for other browsers' lists.
interface RemoteRow {
	createdAt: string;
	metadata: AiSessionMetadata;
	site?: ChatSite;
	summary: AiSessionSummary;
}

interface RemoteChat {
	id: string;
	summary: RemoteRow;
	entryCount: number;
	lease: Lease | null;
}

interface Part {
	seq: number;
	part: number;
	parts: number;
	data: string;
}

type SessionEntry = LoadedAiSession[ 'entries' ][ number ];

// An entry before the store gives it its id, parent and time.
type NewEntry = SessionEntry extends infer Entry
	? Entry extends unknown
		? Omit< Entry, 'id' | 'parentId' | 'timestamp' >
		: never
	: never;

const chatKey = ( id: string ) => `${ CHAT_PREFIX }${ id }`;
const entryPrefix = ( id: string ) => `chat-entry:${ id }:`;
const entryKey = ( id: string, seq: number ) =>
	`${ entryPrefix( id ) }${ String( seq ).padStart( 8, '0' ) }`;

function shortId(): string {
	return crypto.randomUUID().replace( /-/g, '' ).slice( 0, 8 );
}

async function sha256( bytes: Uint8Array ): Promise< string > {
	const digest = new Uint8Array( await crypto.subtle.digest( 'SHA-256', bytes as BufferSource ) );
	return Array.from( digest, ( byte ) => byte.toString( 16 ).padStart( 2, '0' ) ).join( '' );
}

type ImageBlock = { type: 'image'; data?: string; blob?: string };

function isImage( value: object ): value is ImageBlock {
	return ( value as ImageBlock ).type === 'image';
}

// A copy of `value` with every image block passed through `swap`.
async function mapImages(
	value: unknown,
	swap: ( image: ImageBlock ) => Promise< ImageBlock >
): Promise< unknown > {
	if ( Array.isArray( value ) ) {
		return Promise.all( value.map( ( item ) => mapImages( item, swap ) ) );
	}
	if ( ! value || typeof value !== 'object' ) {
		return value;
	}
	if ( isImage( value ) ) {
		return swap( value );
	}
	const entries = await Promise.all(
		Object.entries( value ).map( async ( [ key, item ] ) => [ key, await mapImages( item, swap ) ] )
	);
	return Object.fromEntries( entries );
}

// The entry as the service stores it: its large images in the image store, named by their hash.
async function toRemote( entry: SessionEntry ): Promise< string > {
	const lean = await mapImages( entry, async ( image ) => {
		if ( typeof image.data !== 'string' || image.data.length < INLINE_IMAGE_CHARS ) {
			return image;
		}
		const bytes = fromBase64( image.data );
		const hash = await sha256( bytes );
		const stored = await service( 'HEAD', `/api/blobs/${ hash }` ).then(
			() => true,
			() => false
		);
		if ( ! stored ) {
			await service( 'PUT', `/api/blobs/${ hash }`, bytes );
		}
		const { data: _, ...rest } = image;
		return { ...rest, blob: hash };
	} );
	return toBase64( new TextEncoder().encode( JSON.stringify( lean ) ) );
}

async function fromRemote( data: string ): Promise< SessionEntry > {
	const lean = JSON.parse( new TextDecoder().decode( fromBase64( data ) ) );
	return ( await mapImages( lean, async ( image ) => {
		if ( typeof image.blob !== 'string' ) {
			return image;
		}
		const { blob, ...rest } = image;
		const bytes = await service< Uint8Array >( 'GET', `/api/blobs/${ blob }` ).catch(
			() => new Uint8Array()
		);
		return { ...rest, data: toBase64( bytes ) };
	} ) ) as SessionEntry;
}

/**
 * The user's chats. This browser keeps each one in IndexedDB, where an entry lands first, and the
 * service keeps the record: entries go to it in the background, other browsers read them from it,
 * and a lease says which browser's agent is running a chat.
 */
export class LiveChats {
	// This backend, to the service: the one runner of the chats it holds a lease on.
	private readonly holder = shortId() + shortId();
	private readonly pushes = new Map< string, Promise< void > >();
	private readonly leases = new Map< string, ReturnType< typeof setInterval > >();
	private retryEmptyRead = false;

	// `onChanged` hears of a chat that changed on the service, or of the list with no id.
	constructor( private readonly onChanged: ( sessionId?: string ) => void ) {}

	async list(): Promise< AiSessionSummary[] > {
		const records = await kvRange< ChatRecord >( CHAT_PREFIX );
		const summaries = await Promise.all( records.map( ( record ) => this.summaryOf( record ) ) );
		return summaries.sort( ( a, b ) => b.updatedAt.localeCompare( a.updatedAt ) );
	}

	// The chat with its entries, read from the service first when it has more of them.
	async read( id: string ) {
		let record = await kvGet< ChatRecord >( chatKey( id ) );
		if ( record?.remoteCount && record.remoteCount > record.entryCount ) {
			await this.pullEntries( id ).catch( () => undefined );
			record = await kvGet< ChatRecord >( chatKey( id ) );
			// A failed first page looks like an unopened chat. Let the next poll prompt a retry.
			if ( record?.remoteCount && ! record.entryCount ) {
				this.retryEmptyRead = true;
			}
		}
		return record && { ...record, entries: await kvRange< SessionEntry >( entryPrefix( id ) ) };
	}

	async load( id: string ): Promise< LoadedAiSession > {
		const chat = await this.read( id );
		if ( ! chat ) {
			throw new Error( `Session ${ id } not found` );
		}
		return { summary: await this.summaryOf( chat, chat.entries ), entries: chat.entries };
	}

	async create( site?: ChatSite ): Promise< AiSessionSummary > {
		const record: ChatRecord = {
			id: crypto.randomUUID(),
			createdAt: new Date().toISOString(),
			metadata: {},
			site,
			entryCount: 0,
			lastEntryId: null,
			synced: 0,
			dirty: true,
		};
		await kvSet( chatKey( record.id ), record );
		this.push( record.id );
		return this.summaryOf( record, [] );
	}

	async updateMetadata( id: string, patch: AiSessionMetadata ): Promise< AiSessionSummary > {
		const record = await this.update( id, ( current ) => ( {
			...current,
			metadata: { ...current.metadata, ...patch },
			dirty: true,
		} ) );
		this.push( id );
		return this.summaryOf( record );
	}

	async append( id: string, entry: NewEntry ): Promise< string > {
		// Its entries are the other runner's to write until its turn ends.
		if ( await this.runningElsewhere( id ) ) {
			throw expectedError( 'This chat is running in another browser. Wait for it to finish.' );
		}
		const entryId = shortId();
		await this.update( id, async ( record ) => {
			await kvSet( entryKey( id, record.entryCount ), {
				...entry,
				id: entryId,
				parentId: record.lastEntryId,
				timestamp: new Date().toISOString(),
			} );
			return {
				...record,
				entryCount: record.entryCount + 1,
				lastEntryId: entryId,
				summary: undefined,
			};
		} );
		this.push( id );
		return entryId;
	}

	appendCustom< T extends StudioCustomEntryType >(
		id: string,
		customType: T,
		data: StudioCustomEntryDataMap[ T ]
	) {
		return this.append( id, { type: 'custom', customType, data } );
	}

	// The runner another browser has on the chat, while its lease lasts.
	async runningElsewhere( id: string ): Promise< boolean > {
		const lease = ( await kvGet< ChatRecord >( chatKey( id ) ) )?.lease;
		return !! lease && lease.holder !== this.holder && lease.expiresAt > Date.now();
	}

	async runningElsewhereIds(): Promise< string[] > {
		return ( await kvRange< ChatRecord >( CHAT_PREFIX ) )
			.filter(
				( { lease } ) => lease && lease.holder !== this.holder && lease.expiresAt > Date.now()
			)
			.map( ( { id } ) => id );
	}

	async anyRunningElsewhere(): Promise< boolean > {
		return ( await this.runningElsewhereIds() ).length > 0;
	}

	// Makes this backend the chat's one runner until `release`. Throws when another browser's is.
	async takeLease( id: string ) {
		await this.settled( id );
		const take = () =>
			service( 'POST', `/api/chats/${ id }/lease`, { holder: this.holder, ttl: LEASE_SECONDS } );
		try {
			await take();
		} catch ( error ) {
			if ( error instanceof ServiceError && error.code === 'lease_held' ) {
				throw expectedError( 'This chat is running in another browser. Wait for it to finish.' );
			}
			// Offline: the turn runs here, and its entries go up when the service is back.
			if ( error instanceof ServiceError ) {
				throw error;
			}
		}
		clearInterval( this.leases.get( id ) );
		this.leases.set(
			id,
			setInterval( () => void take().catch( () => undefined ), ( LEASE_SECONDS * 1000 ) / 3 )
		);
	}

	async releaseLease( id: string ) {
		clearInterval( this.leases.get( id ) );
		this.leases.delete( id );
		await this.settled( id );
		await service( 'DELETE', `/api/chats/${ id }/lease`, { holder: this.holder } ).catch(
			() => undefined
		);
	}

	// Reads the service's list: chats made elsewhere, how far each has got, and who runs it.
	async refresh() {
		// Chats the service had before this asked: one it no longer lists was deleted there.
		const sent = ( await kvRange< ChatRecord >( CHAT_PREFIX ) ).filter(
			( { synced, remoteCount, dirty } ) => synced > 0 || remoteCount !== undefined || ! dirty
		);
		const { chats } = await service< { chats: RemoteChat[] } >( 'GET', '/api/chats' );
		const known = new Map(
			( await kvRange< ChatRecord >( CHAT_PREFIX ) ).map( ( record ) => [ record.id, record ] )
		);
		let listChanged = false;
		for ( const remote of chats ) {
			const local = known.get( remote.id );
			const lease = remote.lease && remote.lease.holder !== this.holder ? remote.lease : undefined;
			const ahead = remote.entryCount > ( local?.entryCount ?? 0 );
			const sameRow =
				local?.dirty ||
				JSON.stringify( local?.metadata ) === JSON.stringify( remote.summary.metadata );
			// Until the chat is opened, only its row is here. A partial copy still needs a pull.
			const alreadyListed =
				local?.entryCount === 0 &&
				local.remoteCount === remote.entryCount &&
				JSON.stringify( local.site ) === JSON.stringify( remote.summary.site ) &&
				JSON.stringify( local.remoteSummary ) === JSON.stringify( remote.summary.summary );
			if (
				local &&
				( ! ahead || alreadyListed ) &&
				sameRow &&
				local.lease?.holder === lease?.holder &&
				local.lease?.expiresAt === lease?.expiresAt
			) {
				continue;
			}
			listChanged = true;
			await kvUpdate< ChatRecord | undefined >( chatKey( remote.id ), undefined, ( current ) => ( {
				...( current ?? {
					id: remote.id,
					createdAt: remote.summary.createdAt,
					entryCount: 0,
					lastEntryId: null,
					synced: 0,
				} ),
				// This browser's own changes to the row win until they are sent.
				...( current?.dirty
					? { metadata: current.metadata, site: current.site }
					: { metadata: remote.summary.metadata, site: remote.summary.site } ),
				lease,
				remoteCount: remote.entryCount,
				remoteSummary: remote.summary.summary,
			} ) );
			// A chat whose entries are here follows the service's.
			if ( local?.entryCount && ahead ) {
				await this.pullEntries( remote.id ).catch( () => undefined );
			}
			if ( local ) {
				this.onChanged( remote.id );
			}
		}
		const listed = new Set( chats.map( ( { id } ) => id ) );
		for ( const { id } of sent ) {
			if ( ! listed.has( id ) && ! this.leases.has( id ) ) {
				await kvDelete( chatKey( id ), entryPrefix( id ) );
				listChanged = true;
			}
		}
		if ( listChanged || this.retryEmptyRead ) {
			this.retryEmptyRead = false;
			this.onChanged();
		}
	}

	// Once what every chat has to send is sent, or has failed to.
	async settledAll() {
		await Promise.all( this.pushes.values() );
	}

	private async summaryOf(
		record: ChatRecord,
		entries?: SessionEntry[]
	): Promise< AiSessionSummary > {
		const behind = ( record.remoteCount ?? 0 ) > record.entryCount;
		let summary = behind && ! entries ? record.remoteSummary : record.summary;
		if ( ! summary ) {
			summary = ( await summarizeAiSessionEntries(
				`session:${ record.id }`,
				[
					{ type: 'session', id: record.id, timestamp: record.createdAt },
					...( entries ?? ( await kvRange< SessionEntry >( entryPrefix( record.id ) ) ) ),
				],
				async () => record.createdAt
			) )!;
			if ( ! behind ) {
				await kvUpdate< ChatRecord | undefined >( chatKey( record.id ), undefined, ( current ) =>
					current?.entryCount === record.entryCount ? { ...current, summary } : current
				);
			}
		}
		return {
			...summary,
			...record.metadata,
			ownerSiteId: record.site?.id,
			ownerSitePath: undefined,
			ownerSiteName: record.site?.name,
		};
	}

	private update(
		id: string,
		update: ( record: ChatRecord ) => ChatRecord | Promise< ChatRecord >
	): Promise< ChatRecord > {
		return kvUpdate< ChatRecord | undefined >( chatKey( id ), undefined, ( record ) => {
			if ( ! record ) {
				throw new Error( `Session ${ id } not found` );
			}
			return update( record );
		} ) as Promise< ChatRecord >;
	}

	// Once what the chat has to send is sent, or has failed to.
	private settled( id: string ): Promise< void > {
		return this.pushes.get( id ) ?? Promise.resolve();
	}

	// Sends the chat's new entries and its row to the service, after any send under way.
	private push( id: string ) {
		const next = this.settled( id )
			.then( () => this.send( id ) )
			.catch( () => undefined );
		this.pushes.set( id, next );
	}

	private async send( id: string ) {
		const record = await kvGet< ChatRecord >( chatKey( id ) );
		if ( ! record || ( ! record.dirty && record.synced >= record.entryCount ) ) {
			return;
		}
		const row: RemoteRow = {
			createdAt: record.createdAt,
			metadata: record.metadata,
			site: record.site,
			summary: await this.summaryOf( { ...record, remoteCount: undefined } ),
		};
		if ( record.synced === 0 || record.dirty ) {
			await service( 'PUT', `/api/chats/${ id }`, {
				siteId: record.site?.id ?? null,
				summary: row,
			} );
		}
		let remoteCount = record.synced;
		let request: Part[] = [];
		const flush = async ( last: boolean ) => {
			if ( request.length ) {
				( { entryCount: remoteCount } = await service< { entryCount: number } >(
					'POST',
					`/api/chats/${ id }/entries`,
					{ holder: this.holder, parts: request, ...( last ? { summary: row } : {} ) }
				) );
				request = [];
			}
		};
		for ( let seq = record.synced; seq < record.entryCount; seq++ ) {
			const entry = await kvGet< SessionEntry >( entryKey( id, seq ) );
			const data = entry ? await toRemote( entry ) : '';
			const parts = Math.max( 1, Math.ceil( data.length / PART_CHARS ) );
			for ( let part = 0; part < parts; part++ ) {
				const slice = data.slice( part * PART_CHARS, ( part + 1 ) * PART_CHARS );
				const size = request.reduce( ( sum, item ) => sum + item.data.length + 64, slice.length );
				if ( size > REQUEST_CHARS ) {
					await flush( false );
				}
				request.push( { seq, part, parts, data: slice } );
			}
		}
		await flush( true );
		await this.update( id, ( current ) => ( {
			...current,
			synced: Math.max( current.synced, Math.min( remoteCount, record.entryCount ) ),
			dirty: current.metadata === record.metadata ? false : current.dirty,
		} ) );
	}

	// Reads the entries the service has past the ones here.
	private async pullEntries( id: string ) {
		let more = true;
		while ( more ) {
			const record = await kvGet< ChatRecord >( chatKey( id ) );
			if ( ! record ) {
				return;
			}
			const page = await service< { parts: Part[]; entryCount: number; more: boolean } >(
				'GET',
				`/api/chats/${ id }/entries?after=${ record.entryCount - 1 }`
			);
			const whole = new Map< number, string[] >();
			for ( const part of page.parts ) {
				const pieces = whole.get( part.seq ) ?? [];
				pieces[ part.part ] = part.data;
				whole.set( part.seq, pieces );
			}
			const entries: SessionEntry[] = [];
			let count = record.entryCount;
			// Entries in order, stopping at one the response cut short.
			while ( whole.has( count ) ) {
				const pieces = whole.get( count )!;
				const expected = page.parts.find( ( part ) => part.seq === count )!.parts;
				if ( pieces.filter( ( piece ) => piece !== undefined ).length !== expected ) {
					break;
				}
				entries.push( await fromRemote( pieces.join( '' ) ) );
				count++;
			}
			more = page.more && count > record.entryCount;
			// The entries go in with the row: a chat deleted meanwhile has none, and gets none.
			await this.update( id, async ( current ) => {
				for ( const [ index, entry ] of entries.entries() ) {
					await kvSet( entryKey( id, record.entryCount + index ), entry );
				}
				return {
					...current,
					entryCount: count,
					lastEntryId: entries.at( -1 )?.id ?? record.lastEntryId,
					synced: Math.max( current.synced, count ),
					remoteCount: page.entryCount,
					summary: undefined,
				};
			} );
		}
	}
}
