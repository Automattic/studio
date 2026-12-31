/** A reference to another object of a keyed archive (`NSKeyedArchiver`). */
export class PlistUid {
	readonly index: number;

	constructor( index: number ) {
		this.index = index;
	}
}

const MAX_DEPTH = 64;
const TRAILER_SIZE = 32;
// Seconds between 1970 and 2001, where a property list's dates start.
const EPOCH_OFFSET = 978_307_200;

/**
 * Reads a binary property list, the format of macOS preference files: dictionaries as objects,
 * data as bytes, archive references as `PlistUid`. Throws on anything else.
 */
export function parseBinaryPlist( bytes: Uint8Array ): unknown {
	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const ascii = ( at: number, length: number ) =>
		String.fromCharCode( ...bytes.subarray( at, at + length ) );
	if ( bytes.length < 8 + TRAILER_SIZE || ascii( 0, 6 ) !== 'bplist' ) {
		throw new Error( 'Not a binary property list' );
	}
	const uint = ( at: number, size: number ) => {
		let value = 0;
		for ( let index = 0; index < size; index++ ) {
			value = value * 256 + view.getUint8( at + index );
		}
		return value;
	};
	const trailer = bytes.length - TRAILER_SIZE;
	const offsetSize = view.getUint8( trailer + 6 );
	const refSize = view.getUint8( trailer + 7 );
	const count = uint( trailer + 8, 8 );
	const top = uint( trailer + 16, 8 );
	const table = uint( trailer + 24, 8 );
	const seen = new Map< number, unknown >();

	const read = ( index: number, depth: number ): unknown => {
		if ( seen.has( index ) ) {
			return seen.get( index );
		}
		if ( index >= count || depth > MAX_DEPTH ) {
			throw new Error( 'Malformed binary property list' );
		}
		let at = uint( table + index * offsetSize, offsetSize );
		const marker = view.getUint8( at );
		const info = marker & 0x0f;
		at += 1;
		// A length of 15 means the real one follows, as an integer object.
		const length = () => {
			if ( info !== 0x0f ) {
				return info;
			}
			const size = 1 << ( view.getUint8( at ) & 0x0f );
			const value = uint( at + 1, size );
			at += 1 + size;
			return value;
		};
		const refs = ( total: number ) =>
			Array.from( { length: total }, ( _, item ) => uint( at + item * refSize, refSize ) );
		const value = ( (): unknown => {
			switch ( marker >> 4 ) {
				case 0x0:
					return info === 0x08 ? false : info === 0x09 ? true : null;
				case 0x1: {
					const size = 1 << info;
					return size < 8 ? uint( at, size ) : Number( view.getBigInt64( at + size - 8 ) );
				}
				case 0x2:
					return info === 2 ? view.getFloat32( at ) : view.getFloat64( at );
				case 0x3:
					return new Date( ( view.getFloat64( at ) + EPOCH_OFFSET ) * 1000 );
				case 0x4: {
					const size = length();
					return bytes.slice( at, at + size );
				}
				case 0x5: {
					const size = length();
					return ascii( at, size );
				}
				case 0x6: {
					const size = length();
					return String.fromCharCode(
						...Array.from( { length: size }, ( _, unit ) => view.getUint16( at + unit * 2 ) )
					);
				}
				case 0x8:
					return new PlistUid( uint( at, info + 1 ) );
				case 0xa:
				case 0xc:
					return refs( length() ).map( ( ref ) => read( ref, depth + 1 ) );
				case 0xd: {
					const size = length();
					const all = refs( size * 2 );
					return Object.fromEntries(
						all
							.slice( 0, size )
							.map( ( key, item ) => [
								read( key, depth + 1 ),
								read( all[ size + item ], depth + 1 ),
							] )
							.filter( ( [ key ] ) => typeof key === 'string' )
					);
				}
				default:
					throw new Error( 'Malformed binary property list' );
			}
		} )();
		seen.set( index, value );
		return value;
	};
	return read( top, 0 );
}

const isRecord = ( value: unknown ): value is Record< string, unknown > =>
	typeof value === 'object' && value !== null;

// The root object of a keyed archive, with the objects it refers to in place of the references.
function unarchive( data: unknown ) {
	if ( ! ( data instanceof Uint8Array ) ) {
		return undefined;
	}
	const archive = parseBinaryPlist( data );
	if (
		! isRecord( archive ) ||
		! Array.isArray( archive.$objects ) ||
		! isRecord( archive.$top )
	) {
		return undefined;
	}
	const objects: unknown[] = archive.$objects;
	const resolve = ( value: unknown ) =>
		value instanceof PlistUid ? objects[ value.index ] : value;
	const root = resolve( archive.$top.root );
	return isRecord( root )
		? Object.fromEntries(
				Object.entries( root ).map( ( [ key, value ] ) => [ key, resolve( value ) ] )
		  )
		: undefined;
}

export function tryUnarchive( data: unknown ) {
	try {
		return unarchive( data );
	} catch {
		return undefined;
	}
}
