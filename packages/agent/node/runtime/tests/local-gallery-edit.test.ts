import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gallerySourceId } from '@studio/agent/protocol/gallery-edit';
import { expect, it, vi } from 'vitest';
import type { StudioAgentHost } from '@studio/agent/core/host';
import { prepareGalleryEdit } from '../local-gallery-edit';

const reply = { sessionId: 'chat', entryId: 'flowers:images:0-1', excerpt: 'Sent an image' };
const source = {
	id: gallerySourceId( reply.entryId ),
	name: 'Rose.jpg',
	mimeType: 'image/jpeg' as const,
	dataBase64: '/9j/2Q==',
	size: 4,
};
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
);

it( 'ignores ambiguous sources, site annotations and replies to other chats', async () => {
	const imagesDirectory = vi.fn();
	const host = { ui: {}, imagesDirectory } as unknown as StudioAgentHost;
	expect(
		await prepareGalleryEdit( host, [ source, source ], undefined, 'chat', 'turn' )
	).toBeUndefined();
	expect( await prepareGalleryEdit( host, [ source ], reply, 'another', 'turn' ) ).toBeUndefined();
	expect(
		await prepareGalleryEdit( host, [ source ], undefined, 'chat', 'turn', true )
	).toBeUndefined();
	expect( imagesDirectory ).not.toHaveBeenCalled();
} );

it.each( [
	'edited',
	'rejected',
	'offline',
	'attached',
	'reply',
	'cancelled',
	'unchanged',
	'question',
	'invalid',
] )( 'handles %s output without replacing the original', async ( outcome ) => {
	const directory = await mkdtemp( path.join( tmpdir(), 'gallery-test-' ) );
	const showArtifact = vi.fn();
	const wpCli = vi.fn( async () => ( {
		exitCode: outcome === 'offline' ? 1 : 0,
		stderr: '',
		stdout:
			outcome === 'rejected'
				? '[{"error":"Upload failed"}]'
				: '[{"id":42,"url":"http://localhost/rose-edited.png"}]',
	} ) );
	const host = {
		ui: { showArtifact },
		sites: { resolve: async () => ( { path: directory } ), wpCli },
		imagesDirectory: async () => directory,
	} as unknown as StudioAgentHost;
	try {
		const inputImage =
			outcome === 'attached'
				? { ...source, id: 'attached' }
				: outcome === 'reply'
				? { ...source, id: 'reply-image:' + reply.entryId }
				: source;
		const task = await prepareGalleryEdit(
			host,
			[ inputImage ],
			outcome === 'attached' ? undefined : reply,
			'chat',
			'turn'
		);
		if ( ! task ) throw new Error( 'Missing gallery input' );
		const [ input, output ] = Array.from(
			task.context.matchAll( /"(?:[^"\\]|\\.)*"/g ),
			( match ) => JSON.parse( match[ 0 ] ) as string
		);
		const original = await readFile( input );
		expect( original.toString( 'base64' ) ).toBe( source.dataBase64 );
		if ( outcome !== 'question' )
			await writeFile(
				output,
				outcome === 'invalid' ? 'bad' : outcome === 'unchanged' ? original : png
			);
		const done = task.finish( outcome !== 'cancelled', directory );
		if ( outcome === 'invalid' ) await expect( done ).rejects.toThrow( 'Invalid gallery image' );
		else if ( outcome === 'rejected' || outcome === 'offline' )
			await expect( done ).resolves.toBe( 'import-failed' );
		else await expect( done ).resolves.toBeUndefined();
		await expect( readFile( input ) ).rejects.toMatchObject( { code: 'ENOENT' } );
		if ( ! [ 'attached', 'reply', 'edited', 'offline', 'rejected' ].includes( outcome ) ) {
			expect( showArtifact ).not.toHaveBeenCalled();
			expect( wpCli ).not.toHaveBeenCalled();
			return;
		}
		expect( showArtifact ).toHaveBeenCalledTimes( 1 );
		expect( wpCli ).toHaveBeenCalledTimes( 1 );
		const { widgetProps } = showArtifact.mock.calls[ 0 ][ 0 ].widgets[ 0 ];
		expect( widgetProps ).toMatchObject( {
			galleryParent: outcome === 'attached' ? 'turn:images:0-0' : reply.entryId,
			galleryTurn: 'turn',
			source: { name: 'Rose-edited.png' },
		} );
		expect( path.dirname( widgetProps.source.path ) ).toBe( directory );
		expect( await readFile( widgetProps.source.path ) ).toEqual( png );
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
} );
