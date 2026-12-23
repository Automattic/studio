import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	buildImageRequestBody,
	generateWpcomImages,
	ImageFilteredError,
	interpretImageResponse,
	resolveImageSize,
	TransientImageError,
} from '../images';
import type { WpcomConfig } from '../../config';

const PNG_BASE64 = Buffer.from( [
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
] ).toString( 'base64' );

const WEBP_BASE64 = Buffer.from( 'RIFF\0\0\0\0WEBPVP8 ', 'latin1' ).toString( 'base64' );
const CONFIG = { token: 'token' } as WpcomConfig;

describe( 'buildImageRequestBody', () => {
	it( 'always sends the image alias at medium quality as a WebP, one image, no streaming', () => {
		expect( buildImageRequestBody( { prompt: 'A lake', aspectRatio: 'portrait' } ) ).toEqual( {
			model: 'image',
			prompt: 'A lake',
			quality: 'medium',
			size: '1024x1536',
			output_format: 'webp',
			output_compression: 82,
		} );
	} );
} );

describe( 'buildImageRequestBody with a design request', () => {
	it( 'paints the nearest canvas, at medium at most, with its references described', () => {
		const body = buildImageRequestBody( {
			prompt: 'A section',
			size: '1536x1100',
			quality: 'high',
			references: [
				{
					name: 'board.png',
					bytes: new Uint8Array(),
					mediaType: 'image/png',
					description: 'The brand board.',
				},
			],
		} );
		expect( body ).toMatchObject( { size: '1536x1024', quality: 'medium' } );
		expect( body.prompt ).toContain( '- board.png: The brand board.' );
	} );
} );

describe( 'resolveImageSize', () => {
	it( 'maps landscape and portrait shapes to the route sizes, square otherwise', () => {
		expect( resolveImageSize( 'ultrawide' ) ).toBe( '1536x1024' );
		expect( resolveImageSize( 'card-landscape' ) ).toBe( '1536x1024' );
		expect( resolveImageSize( 'card-portrait' ) ).toBe( '1024x1536' );
		expect( resolveImageSize( 'square' ) ).toBe( '1024x1024' );
		expect( resolveImageSize( undefined ) ).toBe( '1536x1024' );
	} );
} );

describe( 'interpretImageResponse', () => {
	it( 'classifies 429 and 5xx as transient', () => {
		expect( () => interpretImageResponse( 'rate limited', 429 ) ).toThrow( TransientImageError );
		expect( () => interpretImageResponse( 'oops', 503 ) ).toThrow( TransientImageError );
	} );

	it( 'classifies other non-2xx as permanent', () => {
		expect( () => interpretImageResponse( 'forbidden', 403 ) ).toThrow( /HTTP 403/ );
		expect( () => interpretImageResponse( 'forbidden', 403 ) ).not.toThrow( TransientImageError );
	} );

	it( 'detects moderation rejections as safety filtering', () => {
		const blocked = JSON.stringify( {
			error: { code: 'moderation_blocked', message: 'Rejected by the safety system' },
		} );
		expect( () => interpretImageResponse( blocked, 400 ) ).toThrow( ImageFilteredError );
		expect( () =>
			interpretImageResponse( JSON.stringify( { error: { code: 'invalid_value' } } ), 400 )
		).not.toThrow( ImageFilteredError );
	} );

	it( 'extracts PNG bytes from the first result', () => {
		const bytes = interpretImageResponse(
			JSON.stringify( { data: [ { b64_json: PNG_BASE64 } ] } ),
			200
		);
		expect( Buffer.from( bytes ).toString( 'base64' ) ).toBe( PNG_BASE64 );
	} );

	it( 'rejects a response without image data', () => {
		expect( () => interpretImageResponse( JSON.stringify( { data: [] } ), 200 ) ).toThrow(
			/no image data/
		);
	} );

	it( 'rejects bytes that are neither a WebP, a PNG nor a JPEG', () => {
		const gifBase64 = Buffer.from( 'GIF89a' ).toString( 'base64' );
		expect( () =>
			interpretImageResponse( JSON.stringify( { data: [ { b64_json: gifBase64 } ] } ), 200 )
		).toThrow( /neither a WebP, a PNG nor a JPEG/ );
	} );
} );

describe( 'generateWpcomImages with references', () => {
	const request = {
		prompt: 'A section',
		references: [
			{
				name: 'board.png',
				bytes: Buffer.from( PNG_BASE64, 'base64' ),
				mediaType: 'image/png',
				description: 'The board.',
			},
		],
	};
	const image = () =>
		new Response( JSON.stringify( { data: [ { b64_json: WEBP_BASE64 } ] } ), { status: 200 } );
	const refused = () =>
		new Response( JSON.stringify( { code: 'ai_feature_not_permitted' } ), { status: 403 } );

	afterEach( () => vi.unstubAllGlobals() );

	it( 'paints from the pictures themselves', async () => {
		const send = vi.fn( async ( _url: string, _init: { body: string } ) => image() );
		vi.stubGlobal( 'fetch', send );
		const [ result ] = await generateWpcomImages( CONFIG, [ request ] );
		expect( result.ok ).toBe( true );
		expect( send.mock.calls[ 0 ][ 0 ] ).toMatch( /\/images\/edits$/ );
		expect( JSON.parse( send.mock.calls[ 0 ][ 1 ].body ).images ).toEqual( [
			{ image_url: `data:image/png;base64,${ PNG_BASE64 }` },
		] );
	} );

	it( 'paints from their descriptions when pictures are refused, unless they must be seen', async () => {
		const send = vi.fn( async ( url: string ) => ( /edits$/.test( url ) ? refused() : image() ) );
		vi.stubGlobal( 'fetch', send );
		expect( ( await generateWpcomImages( CONFIG, [ request ] ) )[ 0 ].ok ).toBe( true );
		expect( send ).toHaveBeenCalledTimes( 2 );
		const [ strict ] = await generateWpcomImages( CONFIG, [
			{ ...request, mustSeeReferences: true },
		] );
		expect( strict.ok ).toBe( false );
		expect( send ).toHaveBeenCalledTimes( 3 );
	} );
} );
