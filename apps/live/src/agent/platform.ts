import {
	decodePageJobData,
	encodePageJobData,
	posixPath,
	setPlatform,
} from '@studio/agent/browser';
import { edgeTicket } from '../service';
import { kvGet, kvSet } from '../store';
import { readSkillInstructions } from '../user-settings';

const IMAGE_PREFIX = 'image:';

// An address that names this computer or its network. Names aren't resolved here: the hosted
// browser the page tools use is on the public internet, and applies its own rule.
function isLocalAddress( address: string ): boolean {
	const host = address.replace( /^\[|\]$/g, '' ).toLowerCase();
	return (
		/^(0|10|127)\./.test( host ) ||
		/^169\.254\./.test( host ) ||
		/^192\.168\./.test( host ) ||
		/^172\.(1[6-9]|2\d|3[01])\./.test( host ) ||
		/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test( host ) ||
		host === '::' ||
		host === '::1' ||
		/^f[cd][0-9a-f]{2}:/.test( host ) ||
		/^fe[89ab][0-9a-f]:/.test( host )
	);
}

export interface SavedImage {
	bytes: Uint8Array;
	mimeType: string;
}

// An image a tool saved, by the path it was given.
export function readSavedImage( path: string ): Promise< SavedImage | undefined > {
	return kvGet< SavedImage >( `${ IMAGE_PREFIX }${ path.replace( /^file:\/\//, '' ) }` );
}

const MIME_TYPES: Record< string, string > = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
};

// The hosted browser starts one browser at a time, so the jobs go to it one after the other.
let pageJobs: Promise< unknown > = Promise.resolve();

async function runPageJob( name: string, args: unknown[] ): Promise< unknown > {
	const { ticket, edgeUrl } = await edgeTicket();
	// A job the hosted browser's service cuts off has no answer, or one that isn't the Worker's.
	const response = await fetch( new URL( '/page', edgeUrl ), {
		method: 'POST',
		headers: { Authorization: `Bearer ${ ticket }`, 'Content-Type': 'application/json' },
		body: JSON.stringify( { job: name, args: await encodePageJobData( args ) } ),
	} ).catch( () => undefined );
	const answer: { result?: unknown; error?: string } =
		( await response?.json().catch( () => undefined ) ) ?? {};
	if ( answer.error || ! response?.ok ) {
		throw new Error(
			answer.error ??
				'The hosted browser is over its limit for now, and nothing is wrong with the site or the page. Try again in a minute.'
		);
	}
	return decodePageJobData( answer.result );
}

// The agent in a browser: no disk and no browser of its own. Its page tools run on the hosted
// browser behind the edge Worker, and the images they save stay in this browser's storage.
setPlatform( {
	path: posixPath,
	network: {
		isLocal: isLocalAddress,
		isLoopback: ( address ) =>
			/^127\./.test( address ) || address.replace( /^\[|\]$/g, '' ) === '::1',
	},
	runPageJob: ( ( name: string, args: unknown[] ) => {
		const job = pageJobs.then( () => runPageJob( name, args ) );
		pageJobs = job.catch( () => undefined );
		return job;
	} ) as never,
	async readFile( file ) {
		const saved = await readSavedImage( file );
		if ( ! saved ) {
			throw new Error( `ENOENT: no such file, open '${ file }'` );
		}
		return saved.bytes;
	},
	async saveImage( _host, name, bytes ) {
		const path = `/images/${ name }`;
		const mimeType =
			MIME_TYPES[ posixPath.extname( name ).slice( 1 ).toLowerCase() ] ?? 'image/png';
		await kvSet< SavedImage >( `${ IMAGE_PREFIX }${ path }`, { bytes, mimeType } );
		return { path, fileUrl: `file://${ path }` };
	},
	async readUserSkill( skill ) {
		const instructions = await readSkillInstructions( skill.name );
		if ( instructions === undefined ) {
			throw new Error( `The skill ${ skill.name } no longer exists.` );
		}
		return instructions;
	},
} );
