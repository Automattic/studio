#!/usr/bin/env node
// A stdio MCP server with one tool, generate_images, that the CLI shims give
// Claude Code, Codex and agy. It draws with gpt-image-2, as Studio's own
// generate_images does in the bench (see lib/image-gen.mjs), and logs each call
// to $BENCH_IMAGE_LOG.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { generateImages } from '../lib/image-gen.mjs';

// MAX_IMAGES_PER_CALL in Studio's packages/agent/node/tools/generate-images.ts.
const MAX_IMAGES = 20;

const TOOL = {
	name: 'generate_images',
	description:
		'Generate AI images (WebP) from text prompts and write each one to its file. ' +
		`Batch the images a page or site needs into few calls: each call takes up to ${ MAX_IMAGES } images and draws them at the same time. ` +
		'Returns when the images are written, with each path, or the error for an image that failed.',
	inputSchema: {
		type: 'object',
		properties: {
			images: {
				type: 'array',
				minItems: 1,
				maxItems: MAX_IMAGES,
				items: {
					type: 'object',
					properties: {
						path: {
							type: 'string',
							description:
								'File path to write the WebP to (absolute, or relative to the working folder). End it in .webp.',
						},
						prompt: {
							type: 'string',
							description:
								'What the image shows, its style and composition. Never ask for rendered text.',
						},
						aspectRatio: {
							type: 'string',
							enum: [ 'square', 'landscape', 'portrait' ],
							description: 'Canvas shape for the layout slot. Defaults to landscape.',
						},
					},
					required: [ 'path', 'prompt' ],
				},
			},
		},
		required: [ 'images' ],
	},
};

const server = new Server(
	{ name: 'bench-images', version: '1.0.0' },
	{ capabilities: { tools: {} } }
);
server.setRequestHandler( ListToolsRequestSchema, async () => ( { tools: [ TOOL ] } ) );
server.setRequestHandler( CallToolRequestSchema, async ( request ) => {
	const { name, arguments: args } = request.params;
	if ( name !== TOOL.name ) {
		return { isError: true, content: [ { type: 'text', text: `Unknown tool ${ name }` } ] };
	}
	const images = Array.isArray( args?.images ) ? args.images.slice( 0, MAX_IMAGES ) : [];
	if (
		! images.length ||
		images.some( ( i ) => typeof i?.path !== 'string' || typeof i?.prompt !== 'string' )
	) {
		return {
			isError: true,
			content: [
				{ type: 'text', text: 'Give `images`: a list of { path, prompt, aspectRatio? }.' },
			],
		};
	}
	const { results } = await generateImages( images );
	const lines = results.map( ( r ) =>
		r.ok ? `- ${ r.path }` : `- FAILED ${ r.path }: ${ r.error }`
	);
	const failed = results.filter( ( r ) => ! r.ok ).length;
	return {
		isError: failed === results.length,
		content: [
			{
				type: 'text',
				text: `${ results.length - failed } of ${ results.length } images written:\n${ lines.join(
					'\n'
				) }`,
			},
		],
	};
} );

await server.connect( new StdioServerTransport() );
