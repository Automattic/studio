import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { CLI_CLIENT } from '../clients';
import { STUDIO_AGENT_FILE } from '../studio-agent-instructions';
import { buildSystemPrompt, type BuildSystemPromptOptions } from '../system-prompt';

const tools = [ { name: 'wp_cli', promptSnippet: 'Run WP-CLI' }, { name: 'hidden' } ];
const userInstructions = 'Always answer in French.';
const soul = { filename: 'SOUL.md', layer: 'agent', content: 'Keep the books.' };
const memory = { filename: 'MEMORY.md', layer: 'agent', content: 'The rent is due Friday.' };

// The legacy digests were captured before moving any instructions, including the final newline.
it.each< {
	name: string;
	options: BuildSystemPromptOptions;
	digest?: string;
} >( [
	{
		name: 'Multiplayer off',
		options: {},
		digest: '48ccc156faae0881cfa4f3ca9f9d45ccada321ea303af97754975204d0968ca7',
	},
	{
		name: 'Multiplayer off with a client, tools and user instructions',
		options: { client: CLI_CLIENT, tools, userInstructions },
		digest: '3a56682114386f3942affee748c40f278c34758e8a86cdb7466367cf451f9377',
	},
	{
		name: 'external agent',
		options: { external: true },
		digest: '227278afc3cc2259549b524288cc398b52f59c6ae3bcc9257600f9fd6bb3f7d5',
	},
	{
		name: 'external agent with host and user skills',
		options: {
			external: true,
			tools,
			userInstructions,
			hostSkills: [ 'build-site' ],
			userSkills: [ { name: 'custom', description: 'Custom skill' } ],
		},
		digest: '0bd1cf044493923e920452b60b637152c753bb64b50ed1384a6eb372471a1fe3',
	},
	{
		name: 'WordPress Studio before its home exists',
		options: {
			tools,
			userInstructions,
			bot: { name: 'WordPress Studio', files: [ STUDIO_AGENT_FILE ] },
		},
	},
	{
		name: 'WordPress Studio with files from its home',
		options: {
			tools,
			userInstructions,
			bot: { name: 'WordPress Studio', files: [ STUDIO_AGENT_FILE, soul, memory ] },
		},
	},
	{
		name: 'another bot',
		options: { tools, userInstructions, bot: { name: 'Ledger', files: [ soul, memory ] } },
	},
] )( 'builds the prompt for $name', ( { options, digest } ) => {
	const prompt = buildSystemPrompt( options );
	if ( digest ) {
		expect( createHash( 'sha256' ).update( prompt ).digest( 'hex' ) ).toBe( digest );
		return;
	}

	const bot = options.bot!;
	const opening = 'You are WordPress Studio, built by Automattic.';
	expect( prompt.startsWith( `${ opening } In this chat you are ${ bot.name },` ) ).toBe( true );
	const reference = buildSystemPrompt( {
		tools,
		userInstructions,
		bot: { name: 'Bot', files: [] },
	} );
	const shared = reference.trimEnd().replace( 'you are Bot,', `you are ${ bot.name },` );
	expect( shared ).toContain( '<group_chat>' );
	expect( shared ).toContain( '- wp_cli: Run WP-CLI' );
	expect( shared ).not.toContain( '- hidden' );
	expect( shared ).toContain( userInstructions );
	expect( shared ).not.toMatch(
		/WordPress Studio Code|Working cadence|Skill routing|Change a site through/
	);
	const files = bot.files.map(
		( { filename, content } ) => `<file name="${ filename }" yours="true">\n${ content }\n</file>`
	);
	expect( prompt ).toBe( `${ shared }\n\n${ files.join( '\n\n' ) }\n` );
} );
