import { READ_ONLY, type ToolAnnotations } from '@studio/agent/core/tools/define-tool';

export interface FileToolPrompt {
	promptSnippet: string;
	annotations?: ToolAnnotations;
	readsOnly?: () => boolean;
}

// What the system prompt's tool list says about the file and shell tools
// Studio takes from pi, under the names Studio registers them with, and which
// of them only read. How big each call may be is part of the working cadence
// (system-prompt.ts).
const FILE_TOOL_SNIPPETS: Record< string, string > = {
	Read: 'Read file contents',
	Write: 'Create or overwrite files',
	Edit: 'Make precise file edits with exact text replacement, several disjoint edits in one call',
	Bash: 'Execute shell commands (ls, grep, find, etc.)',
	Grep: 'Search file contents for patterns (respects .gitignore)',
	Glob: 'Find files by glob pattern (respects .gitignore)',
	Ls: 'List directory contents',
};

const READING_FILE_TOOLS = new Set( [ 'Read', 'Grep', 'Glob', 'Ls' ] );

export function getFileToolPrompt( toolName: string ): FileToolPrompt | undefined {
	const promptSnippet = FILE_TOOL_SNIPPETS[ toolName ];
	if ( ! promptSnippet ) return undefined;
	return {
		promptSnippet,
		...( READING_FILE_TOOLS.has( toolName ) ? { annotations: READ_ONLY } : {} ),
		// What a shell command changed is unknown, so it counts as a read: it never reloads the preview.
		...( toolName === 'Bash' ? { readsOnly: () => true } : {} ),
	};
}
