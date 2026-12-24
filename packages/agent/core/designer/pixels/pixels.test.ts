import { describe, expect, it } from 'vitest';
import * as pixels from './index';
import { sectionFoot } from './band';

const painting = () => {
	const image = pixels.blank( 400, 300, '#f4efe6' );
	pixels.paste( image, pixels.blank( 200, 60, '#2f4a3a' ), 100, 80 );
	pixels.paste( image, pixels.blank( 400, 100, '#ff00ff' ), 0, 200 );
	return image;
};

describe( 'pixels', () => {
	it( 'encodes and decodes PNG and JPEG at their size', async () => {
		const image = painting();
		const png = await pixels.png( image );
		expect( pixels.mediaTypeOf( png ) ).toBe( 'image/png' );
		expect( await pixels.decode( png ) ).toMatchObject( { width: 400, height: 300 } );
		const jpeg = await pixels.jpeg( image );
		expect( pixels.mediaTypeOf( jpeg ) ).toBe( 'image/jpeg' );
		expect( await pixels.decode( jpeg ) ).toMatchObject( { width: 400, height: 300 } );
	} );

	it( 'resizes and crops', () => {
		const image = painting();
		expect( pixels.resizeToWidth( image, 200 ) ).toMatchObject( { width: 200, height: 150 } );
		const crop = pixels.crop( image, 100, 80, 200, 60 );
		expect( pixels.edgeColour( crop ) ).toBe( '#2f4a3a' );
	} );

	it( 'finds a section’s foot above the magenta band', () => {
		const image = painting();
		const foot = sectionFoot( pixels.rgb( image ), image.width, image.height, 40 );
		expect( foot?.by ).toBe( 'band' );
		expect( foot?.rows ).toBeGreaterThan( 180 );
		expect( foot?.rows ).toBeLessThanOrEqual( 200 );
	} );
} );
