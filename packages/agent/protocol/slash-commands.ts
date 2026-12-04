import { __ } from '@wordpress/i18n';

export interface SkillSlashCommand {
	name: string;
	displayName?: string;
	description: string;
}

export const getAiSkillCommands = (): SkillSlashCommand[] => [
	{
		name: 'annotate',
		displayName: __( 'Visual Annotations' ),
		description: __( 'Annotate site elements visually in a browser.' ),
	},
	{
		name: 'taxonomist',
		displayName: __( 'Taxonomist' ),
		description: __( 'Optimize category taxonomy with AI.' ),
	},
	{
		name: 'need-for-speed',
		displayName: __( 'Performance audit' ),
		description: __( 'Run a performance audit on a site.' ),
	},
	{
		name: 'rank-me-up',
		displayName: __( 'SEO audit' ),
		description: __( 'Run an on-page SEO audit on a site.' ),
	},
	{
		name: 'liberate',
		displayName: __( 'Liberate' ),
		description: __( 'Migrate & rebuild a site from a closed platform.' ),
	},
	{
		name: 'create-skill',
		displayName: __( 'Create skill' ),
		description: __( 'Teach agents a task to do the same way each time.' ),
	},
	{
		name: 'feedback',
		displayName: __( 'Send feedback' ),
		description: __( 'Request a feature or report a bug.' ),
	},
];

export interface SlashCommandMatches {
	open: boolean;
	matches: SkillSlashCommand[];
}

// A trailing slash token searches commands and skills. A dollar token searches only skills.
export function getSlashCommandMatches(
	value: string,
	previewPrompt: string | null | undefined,
	composerCommands: SkillSlashCommand[] = [],
	skills: SkillSlashCommand[] = getAiSkillCommands()
): SlashCommandMatches {
	if ( previewPrompt ) {
		return { open: false, matches: [] };
	}
	const match = /(?:^|\s)([/$])([\w-]*)$/.exec( value );
	if ( ! match ) {
		return { open: false, matches: [] };
	}
	const query = match[ 2 ].toLowerCase();
	const candidates = match[ 1 ] === '$' ? skills : [ ...composerCommands, ...skills ];
	const matches = candidates.filter(
		( command ) =>
			command.name.toLowerCase().includes( query ) ||
			command.displayName?.toLowerCase().includes( query ) ||
			command.description.toLowerCase().includes( query )
	);
	if ( matches.length === 0 ) {
		return { open: false, matches: [] };
	}
	// A fragment that is exactly a name puts that entry first, so `/auto` picks
	// Auto rather than Auto-start, which comes before it.
	const isExact = ( command: SkillSlashCommand ) => command.name.toLowerCase() === query;
	return {
		open: true,
		matches: [
			...matches.filter( isExact ),
			...matches.filter( ( command ) => ! isExact( command ) ),
		],
	};
}

export function buildSkillInvocationPrompt( name: string ): string {
	return `Run the /${ name } skill using the Skill tool.`;
}

// Which predefined skill a prompt invokes, or `undefined`. Handles the shapes that reach the
// agent: the bare `/rank-me-up`, the command with arguments (`/feedback the preview broke`), and
// the sentence the bare form expands into. Only catalog names are returned — callers report this
// to analytics.
export function resolveSkillFromPrompt( prompt: string ): string | undefined {
	const trimmed = prompt.trim();
	const name = trimmed.startsWith( '/' )
		? trimmed.slice( 1 ).split( /\s/, 1 )[ 0 ]
		: getAiSkillCommands().find( ( cmd ) => buildSkillInvocationPrompt( cmd.name ) === trimmed )
				?.name;
	return getAiSkillCommands().find( ( cmd ) => cmd.name === name )?.name;
}

// Expand a bare skill prompt (e.g. `/rank-me-up`) into the instruction the
// agent acts on, matching the CLI's interactive main loop. A command with
// arguments is passed through, so the agent sees what the user typed after it.
export function expandSkillCommandPrompt( prompt: string ): string {
	const name = resolveSkillFromPrompt( prompt );
	return name && prompt.trim() === `/${ name }` ? buildSkillInvocationPrompt( name ) : prompt;
}
