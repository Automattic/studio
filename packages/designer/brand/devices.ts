import { askJson } from '../json';
import { DEVICES_INSTRUCTIONS } from './paint-prompts';
import type { BrandTokens } from '../tokens';
import type { Capabilities } from '../types';

const MOST = 6;

/** The graphic devices a card of the board shows, named so that a section can call for one. */
export const nameDevices = (
	caps: Capabilities,
	card: Uint8Array,
	{ motifs, color }: BrandTokens
): Promise< NonNullable< BrandTokens[ 'devices' ] > > =>
	askJson(
		caps,
		{
			operation: 'devices',
			instructions: DEVICES_INSTRUCTIONS,
			messages: [
				{
					role: 'user',
					content: [
						{
							type: 'text',
							text: `Motifs as the tokens describe them: ${ motifs }\nPalette: ${ color.palette
								.map( ( { name, hex } ) => `${ name } ${ hex }` )
								.join( ', ' ) }.`,
						},
						{ type: 'image', bytes: card, mediaType: 'image/jpeg' },
					],
				},
			],
			maxTokens: 3000,
		},
		( value ) => {
			const { devices } = value as { devices?: BrandTokens[ 'devices' ] };
			const said = ( devices ?? [] ).filter(
				( device ) => device?.name && device.description && device.use
			);
			if ( ! said.length ) {
				throw new Error( 'devices must list each device with a name, a description and a use' );
			}
			return said.slice( 0, MOST );
		}
	);
