import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { previewApiKey } from '../api-key';
import { openrouterConfigSchema, type OpenrouterConfig } from './config';
import type { AiModel, Provider } from '../types';

export const OPENROUTER_MODEL_PREFIX = 'openrouter/';

// Models that run Studio Code's tools well, out of the hundreds OpenRouter routes to: the ones an
// account offers until its owner picks others from the catalog.
export const OPENROUTER_AI_MODELS = [
	{ id: 'openrouter/anthropic/claude-sonnet-5.6', label: () => 'Sonnet 5.6' },
	{ id: 'openrouter/anthropic/claude-opus-5.6', label: () => 'Opus 5.6' },
	{ id: 'openrouter/openai/gpt-6.1-terra', label: () => 'GPT-6.1 Terra' },
	{ id: 'openrouter/google/gemini-4-carbon', label: () => 'Gemini 4 Carbon' },
	{ id: 'openrouter/x-ai/grok-4.7', label: () => 'Grok 4.7' },
	{ id: 'openrouter/deepseek/deepseek-v4.1-flash', label: () => 'DeepSeek V4.1 Flash' },
	{ id: 'openrouter/moonshotai/kimi-k3', label: () => 'Kimi K3' },
] as const satisfies readonly AiModel[];

// The cheapest model of each maker. A short call beside the chat stays with the maker of the chat's
// model, so the chat's text goes to no other company; a maker not listed here gets no such call.
const OPENROUTER_CHEAP_MODELS = [
	'openrouter/anthropic/claude-haiku-5.5',
	'openrouter/openai/gpt-6-luna',
	'openrouter/google/gemini-2.5-flash-lite',
	'openrouter/x-ai/grok-4.3',
	'openrouter/meta/muse-ember-1.1',
	'openrouter/deepseek/deepseek-v4-flash',
] as const;

// `openrouter/anthropic/` of `openrouter/anthropic/claude-sonnet-5.6`.
const makerOf = ( id: string ) => id.slice( 0, id.lastIndexOf( '/' ) + 1 );

export const openrouterConnectInput = () =>
	z.object( {
		apiKey: z
			.string()
			.trim()
			.min( 1, __( 'API key is required' ) )
			.meta( {
				title: __( 'OpenRouter API key' ),
				description: __( 'Usage is paid with your OpenRouter credits.' ),
				examples: [ 'sk-or-v1-…' ],
				writeOnly: true,
			} ),
	} );

// https://openrouter.ai/brand/v2/openrouter-glyph-dark.svg
const mark =
	'<path d="M303.9,17.2c42.8,0,77.5,34.7,77.5,77.5s-34.7,77.5-77.5,77.5l76.9,76.9c9.8,9.8,2.8,26.5-11,26.5h-220.9c-71.3,0-129.1-57.8-129.1-129.1S77.6,17.2,149,17.2h155ZM149,68.9c-42.8,0-77.5,34.7-77.5,77.5s34.7,77.5,77.5,77.5,77.5-34.7,77.5-77.5-34.7-77.5-77.5-77.5Z"/>';

export const openrouterProvider: Provider< OpenrouterConfig > = {
	id: 'openrouter',
	label: 'OpenRouter',
	description: () => __( 'Use your OpenRouter credits.' ),
	learnMoreUrl: 'https://openrouter.ai/docs/quickstart',
	icon: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="12.6 -43.6 380 380" fill="currentColor">${ mark }</svg>`,
	logo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-37.4 -93.6 480 480"><rect x="-37.4" y="-93.6" width="480" height="480" fill="#03080A"/><g fill="#C8FF00">${ mark }</g></svg>`,
	account: {
		configSchema: openrouterConfigSchema,
		methods: [
			{ id: 'sign-in', label: () => __( 'Sign in with OpenRouter' ), kind: 'loopback' },
			{
				id: 'api-key',
				label: () => __( 'API key' ),
				kind: 'form',
				input: openrouterConnectInput,
				instructions: () =>
					__(
						'Create a key in your [OpenRouter settings](https://openrouter.ai/settings/keys), then paste it below.'
					),
			},
		],
		describe: ( config ) => ( {
			method: config.method,
			summary: previewApiKey( config.apiKey ),
			models: config.models?.map( ( model ) => ( {
				id: `${ OPENROUTER_MODEL_PREFIX }${ model.slug }` as const,
				label: model.label,
				supportsImages: model.images,
				thinking: model.reasoning,
			} ) ),
			links: [ { label: __( 'Manage credits' ), url: 'https://openrouter.ai/settings/credits' } ],
		} ),
	},
	ai: {
		models: OPENROUTER_AI_MODELS,
		defaultModel: 'openrouter/anthropic/claude-sonnet-5.6',
		designModel: 'openrouter/anthropic/claude-opus-5.6',
		cheapModel: ( chatModel ) =>
			OPENROUTER_CHEAP_MODELS.find( ( id ) => makerOf( id ) === makerOf( chatModel ) ),
		catalog: { prefixes: [ OPENROUTER_MODEL_PREFIX ] },
	},
};
