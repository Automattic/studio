import { describe, expect, it } from 'vitest';
import {
	STALE_IMAGE_PLACEHOLDER_TEXT,
	stripStaleImagesFromContext,
} from '@studio/agent/core/runtime-guards/strip-stale-images';
import type { Message } from '@earendil-works/pi-ai';

const screenshot = ( id: number, bytes: number ): Message => ( {
	role: 'toolResult',
	toolCallId: `tool-${ id }`,
	toolName: 'take_screenshot',
	content: [ { type: 'image', data: 'x'.repeat( bytes ), mimeType: 'image/jpeg' } ],
	isError: false,
	timestamp: id,
} );

const stripped = { content: [ { type: 'text', text: STALE_IMAGE_PLACEHOLDER_TEXT } ] };

describe( 'stripStaleImagesFromContext', () => {
	it( 'keeps the newest images that fit the budget and replaces older ones', () => {
		const messages = [ screenshot( 1, 4 ), screenshot( 2, 4 ), screenshot( 3, 4 ) ];

		const result = stripStaleImagesFromContext( { messages }, 8 );

		expect( result.messages ).toEqual( [
			expect.objectContaining( stripped ),
			messages[ 1 ],
			messages[ 2 ],
		] );
	} );

	it( 'keeps only the newest image of a message that alone exceeds the budget', () => {
		const image = { type: 'image' as const, data: 'x'.repeat( 100 ), mimeType: 'image/jpeg' };
		const captures = { ...screenshot( 2, 0 ), content: [ image, image ] } as Message;

		const result = stripStaleImagesFromContext(
			{ messages: [ screenshot( 1, 4 ), captures ] },
			10
		);

		expect( result.messages ).toEqual( [
			expect.objectContaining( stripped ),
			expect.objectContaining( {
				content: [ { type: 'text', text: STALE_IMAGE_PLACEHOLDER_TEXT }, image ],
			} ),
		] );
	} );
} );
