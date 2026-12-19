import { entriesToTranscriptItems } from '../transcript-items';
import { gallerySourceId } from '@studio/agent/protocol/gallery-edit';
import { expect, it } from 'vitest';
import { attachmentRows } from './rows';
import { contextImage, findReplyImage } from '@/data/image-reply';
import { promptEntry, turnClosedEntry } from '@/test/session-entries';
import { galleryHistory, gallerySubmission, pendingGalleryEdit } from './versions';
import type { SessionEntry } from '@/data/core';

const entryId = 'flowers:images:0-1';
const reply = { sessionId: 'chat', entryId, excerpt: 'Sent an image' };
const previewDataUrl = 'data:image/png;base64,eA==';
const source = contextImage( entryId, previewDataUrl, 'Rose.png' )!;
const edit = {
	...promptEntry( 'crop' ),
	data: {
		source: 'prompt',
		text: 'crop',
		reply,
		attachments: [ { kind: 'image', id: gallerySourceId( entryId ), previewDataUrl } ],
	},
} as SessionEntry;

it( 'keeps automatic captures private in replies and gallery submissions', () => {
	const capture = { ...source, annotationCapture: true, previewDataUrl };
	const entry = {
		...promptEntry( 'Region' ),
		id: 'region',
		data: { source: 'prompt', text: 'Region', attachments: [ capture ] },
	} as SessionEntry;
	const id = 'region:images:0-0';
	expect( findReplyImage( id, [ entry ] )?.annotationCapture ).toBe( true );
	const [ row ] = attachmentRows( [ capture ] );
	if ( ! ( 'images' in row ) ) throw new Error( 'Expected a photo' );
	const [ item ] = row.images;
	const photo = contextImage( id, item.src ?? undefined, item.name, item.annotationCapture )!;
	expect(
		gallerySubmission( { reply: { ...reply, entryId: id } }, photo ).images?.[ 0 ].annotationCapture
	).toBe( true );
} );

it( 'includes the focused original once alongside a crop and respects explicit replies', () => {
	const crop = { ...source, id: 'crop', dataBase64: 'eQ==' };
	const options = { reply, images: [ crop ] };
	const result = gallerySubmission( options, source );
	expect( result.images?.map( ( image ) => image.id ) ).toEqual( [
		'crop',
		gallerySourceId( entryId ),
	] );
	expect( gallerySubmission( { ...options, images: [ source ] }, source ).images ).toHaveLength(
		1
	);
	expect( gallerySubmission( options, { ...source, entryId: 'other' } ) ).toBe( options );
} );

it( 'tracks only the pending turn and clears its working state on interruption', () => {
	expect( pendingGalleryEdit( [ edit ] ) ).toBe( entryId );
	expect( pendingGalleryEdit( [ edit, turnClosedEntry( 'interrupted' ) ] ) ).toBeUndefined();
} );

function version( id: string, parent: string ): SessionEntry {
	return {
		...promptEntry( id ),
		customType: 'studio.chat_artifact',
		data: {
			id,
			version: 1,
			widgets: [
				{
					type: 'media',
					widgetProps: {
						mediaKind: 'image',
						alt: id,
						source: { type: 'local', path: '/' + id + '.png', name: id + '.png' },
						galleryParent: parent,
						galleryTurn: id,
					},
				},
			],
		},
	} as SessionEntry;
}

it( 'reconstructs edits and branches to the right of their source from any linked reply', () => {
	const original = {
		...promptEntry( 'flowers' ),
		id: 'flowers',
		data: {
			source: 'prompt',
			text: 'flowers',
			attachments: [ 'Iris', 'Rose', 'Tulip' ].map( ( name ) => ( {
				kind: 'image',
				name,
				previewDataUrl,
			} ) ),
		},
	} as SessionEntry;
	const groups = galleryHistory(
		entriesToTranscriptItems( [
			original,
			edit,
			version( 'crop', entryId ),
			version( 'rotate', 'crop:images:0-0' ),
			version( 'brighten', entryId ),
			version( 'iris edit', 'flowers:images:0-0' ),
		] )
	);
	const photos = groups.get( 'flowers:images:0' );

	expect( photos?.map( ( photo ) => photo.label ) ).toEqual( [
		'Iris',
		'iris edit',
		'Rose',
		'crop',
		'rotate',
		'brighten',
		'Tulip',
	] );
	expect( photos?.map( ( photo ) => photo.origin ) ).toEqual( [ 0, 0, 1, 1, 1, 1, 2 ] );
	expect( photos?.[ 5 ].parent ).toBe( entryId );
	expect( groups.get( 'brighten:images:0' ) ).toBe( photos );
	expect( groups.get( 'rotate:images:0' ) ).toBe( photos );
} );
