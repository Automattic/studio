import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kvRange } from '../store';
import { StaticSessions } from './sessions';

const { records } = vi.hoisted( () => ( { records: new Map< string, unknown >() } ) );

vi.mock( '../store', () => ( {
	kvGet: vi.fn( async ( key: string ) => records.get( key ) ),
	kvSet: vi.fn( async ( key: string, value: unknown ) => records.set( key, value ) ),
	kvRange: vi.fn( async ( prefix: string ) =>
		[ ...records.entries() ]
			.filter( ( [ key ] ) => key.startsWith( prefix ) )
			.sort( ( [ a ], [ b ] ) => a.localeCompare( b ) )
			.map( ( [ , value ] ) => value )
	),
	kvUpdate: vi.fn(
		async ( key: string, fallback: unknown, update: ( value: unknown ) => unknown ) => {
			const value = await update( records.get( key ) ?? fallback );
			records.set( key, value );
			return value;
		}
	),
} ) );

beforeEach( () => {
	records.clear();
	vi.clearAllMocks();
} );

describe( 'web session message search', () => {
	it( 'reuses messages until another entry is appended', async () => {
		const sessions = new StaticSessions();
		const { id } = await sessions.create();
		await sessions.appendCustom( id, 'studio.user_prompt', {
			source: 'prompt',
			text: 'Use indigo',
		} );
		expect( await sessions.searchMessages( 'indigo', [ id ] ) ).toHaveLength( 1 );
		expect( await sessions.searchMessages( 'indigo', [ id ] ) ).toHaveLength( 1 );
		const entryReads = () =>
			vi.mocked( kvRange ).mock.calls.filter( ( [ prefix ] ) => prefix === `agent-entry:${ id }:` );
		expect( entryReads() ).toHaveLength( 1 );

		await sessions.appendCustom( id, 'studio.user_prompt', {
			source: 'prompt',
			text: 'Use coral',
		} );
		expect( await sessions.searchMessages( 'coral', [ id ] ) ).toHaveLength( 1 );
		expect( entryReads() ).toHaveLength( 2 );
	} );
} );
