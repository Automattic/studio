import { describe, expect, it } from 'vitest';
import { validateBlueprint } from './validate';

describe( 'validateBlueprint', () => {
	it( 'returns a Blueprint that matches the schema', async () => {
		const blueprint = {
			preferredVersions: { php: '8.3', wp: 'latest' },
			steps: [
				{
					step: 'installPlugin',
					pluginData: { resource: 'wordpress.org/plugins', slug: 'akismet' },
				},
			],
		};
		expect( await validateBlueprint( blueprint ) ).toBe( blueprint );
	} );

	it( 'names an unknown property and where it is', async () => {
		await expect( validateBlueprint( { name: 'my-package', version: '1.0.0' } ) ).rejects.toThrow(
			'"name" is not a valid Blueprint property'
		);
		await expect( validateBlueprint( { steps: [ { step: 'notAStep' } ] } ) ).rejects.toThrow(
			'at /steps/0'
		);
	} );

	it( 'rejects Blueprint v2 and values that are not objects', async () => {
		await expect( validateBlueprint( { version: 2 } ) ).rejects.toThrow( 'Blueprint v2 format' );
		await expect( validateBlueprint( null ) ).rejects.toThrow();
		await expect( validateBlueprint( [] ) ).rejects.toThrow();
	} );
} );
