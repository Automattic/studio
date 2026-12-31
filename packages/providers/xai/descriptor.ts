import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { previewApiKey } from '../api-key';
import { xaiConfigSchema, type XaiConfig } from './config';
import type { AiModel, Provider } from '../types';

export const XAI_AI_MODELS = [
	{ id: 'grok-4.7', label: () => 'Grok 4.7' },
	{ id: 'grok-4.3', label: () => 'Grok 4.3' },
] as const satisfies readonly AiModel[];

export const xaiConnectInput = () =>
	z.object( {
		apiKey: z
			.string()
			.trim()
			.min( 1, __( 'API key is required' ) )
			.meta( {
				title: __( 'xAI API key' ),
				description: __( 'Usage is billed through your xAI account.' ),
				examples: [ 'xai-…' ],
				writeOnly: true,
			} ),
	} );

// The SpaceX symbol used by SpaceX Super Intelligence.
const mark =
	'<path d="M352 522 57 305H308L490 436Q417 478 352 522ZM766 831 545 668Q619 612 670 576L1018 831ZM294 831H40L70 803Q208 668 450.5 506.5Q693 345 1145.5 190Q1598 35 2216 0Q1995 19 1684.5 88.5Q1374 158 989 339Q604 520 294 831Z"/>';

export const xaiProvider: Provider< XaiConfig > = {
	id: 'xai',
	label: 'xAI',
	description: () => __( 'Use Grok Build or an xAI API key.' ),
	learnMoreUrl: 'https://docs.x.ai/docs/overview',
	icon: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 0 2176 831" fill="currentColor">${ mark }</svg>`,
	logo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-200 -734.5 2300 2300"><rect x="-200" y="-734.5" width="2300" height="2300" fill="#000"/><g fill="#FFFFFF">${ mark }</g></svg>`,
	account: {
		configSchema: xaiConfigSchema,
		methods: [
			{ id: 'grok', label: () => __( 'Sign in with Grok Build' ), kind: 'device' },
			{
				id: 'api-key',
				label: () => __( 'API key' ),
				kind: 'form',
				input: xaiConnectInput,
				instructions: () =>
					__( 'Create a key in the [xAI Console](https://console.x.ai), then paste it below.' ),
			},
		],
		describe: ( config ) => {
			const { models } = config;
			return config.method === 'api-key'
				? { method: config.method, summary: previewApiKey( config.apiKey ), models }
				: {
						method: config.method,
						note: __( 'Using Grok Build' ),
						links: [ { label: __( 'Manage usage' ), url: 'https://grok.com' } ],
						models,
				  };
		},
	},
	ai: {
		models: XAI_AI_MODELS,
		defaultModel: 'grok-4.7',
		designModel: 'grok-4.7',
		cheapModel: 'grok-4.3',
		catalog: { prefixes: [ 'grok-' ] },
		generatesImages: () => true,
	},
};
