import { describe, expect, it } from 'vitest';
import { getFileWriteProgressLabel, getStreamingFileWrite } from '../file-write-progress';

const message = ( ...content: unknown[] ) => ( { role: 'assistant', content } );
const call = ( name: string, args: Record< string, unknown > ) => ( {
	type: 'toolCall',
	id: 'call-1',
	name,
	arguments: args,
} );

describe( 'getStreamingFileWrite', () => {
	it( 'reads the file and the text written so far from a partial Write', () => {
		expect(
			getStreamingFileWrite(
				message(
					{ type: 'text', text: 'Now the stylesheet.' },
					call( 'Write', {
						path: '/site/wp-content/themes/lumen/style.css',
						content: 'a'.repeat( 5000 ),
					} )
				)
			)
		).toEqual( {
			toolCallId: 'call-1',
			tool: 'Write',
			path: '/site/wp-content/themes/lumen/style.css',
			size: 5000,
		} );
	} );

	it( 'adds up the new text of an Edit, with its last entry still open', () => {
		expect(
			getStreamingFileWrite(
				message(
					call( 'Edit', {
						path: 'style.css',
						edits: [ { oldText: 'x'.repeat( 900 ), newText: 'a'.repeat( 300 ) }, { oldText: 'y' } ],
					} )
				)
			)?.size
		).toBe( 300 );
	} );

	it( 'waits until the path is complete', () => {
		expect( getStreamingFileWrite( message( call( 'Write', {} ) ) ) ).toBeNull();
		expect( getStreamingFileWrite( message( call( 'Write', { path: '/site/sty' } ) ) ) ).toBeNull();
		expect( getStreamingFileWrite( message( call( 'Edit', { path: 'style.css' } ) ) ) ).toBeNull();
	} );

	it( 'reports only the call the model is writing now', () => {
		const finished = call( 'Write', { path: 'a.css', content: 'a'.repeat( 4000 ) } );
		expect(
			getStreamingFileWrite( message( finished, call( 'wp_cli', { command: 'post list' } ) ) )
		).toBeNull();
		expect(
			getStreamingFileWrite( message( finished, { type: 'text', text: 'Done.' } ) )
		).toBeNull();
		expect( getStreamingFileWrite( message() ) ).toBeNull();
		expect( getStreamingFileWrite( undefined ) ).toBeNull();
	} );
} );

describe( 'getFileWriteProgressLabel', () => {
	const write = {
		toolCallId: 'call-1',
		tool: 'Write' as const,
		path: '/site/themes/lumen/style.css',
	};

	it( 'names the file, and its size once there is a kilobyte of it', () => {
		expect( getFileWriteProgressLabel( { ...write, size: 200 } ) ).toBe( 'Writing style.css' );
		expect( getFileWriteProgressLabel( { ...write, size: 12 * 1024 + 300 } ) ).toBe(
			'Writing style.css (12 KB)'
		);
		expect( getFileWriteProgressLabel( { ...write, tool: 'Edit', size: 2048 } ) ).toBe(
			'Editing style.css (2 KB)'
		);
	} );

	it( 'reads the file name from a Windows path', () => {
		expect(
			getFileWriteProgressLabel( { ...write, path: 'C:\\sites\\lumen\\style.css', size: 0 } )
		).toBe( 'Writing style.css' );
	} );
} );
