/**
 * The agent apps that Settings connects to Studio. Browser-safe: the hosts
 * connect them with `connect-agent-app.ts`.
 */
export const AGENT_APP_IDS = [ 'claude-code', 'codex', 'cursor', 'grok-build' ] as const;

export type AgentAppId = ( typeof AGENT_APP_IDS )[ number ];

export const BOT_APP_IDS = [ 'claude-code', 'codex' ] as const;
export type BotAppId = ( typeof BOT_APP_IDS )[ number ];
export const BOT_APP_NAMES: Record< BotAppId, string > = {
	'claude-code': 'Claude Code',
	codex: 'Codex',
};

// Keep the floors in step with the pinned adapters (checked by the CLI build).
export const BOT_APP_RUNTIME = {
	'claude-code': {
		adapter: 'claude-agent-acp',
		command: 'claude',
		executableEnv: 'CLAUDE_CODE_EXECUTABLE',
		minimumVersion: '2.1.327',
		signInStatus: [ 'auth', 'status', '--text' ],
	},
	codex: {
		adapter: 'codex-acp',
		command: 'codex',
		executableEnv: 'CODEX_PATH',
		minimumVersion: '0.166.0',
		signInStatus: [ 'login', 'status' ],
	},
} as const;

export interface AgentApp {
	id: AgentAppId;
	installed: boolean;
	// The command is available for bot turns, independent of plugin support.
	botApp?: BotAppId;
	botIssue?: string;
	// Has the Studio plugin.
	connected: boolean;
	updateStatus?: 'available' | 'failed' | 'updating';
}

export const AGENT_PLUGIN_URLS: Partial< Record< AgentAppId, string > > = {
	codex: 'https://chatgpt.com/plugins/plugins_6ad3ad9e33f48191b7ee5f08bf3b6e7e?open_in_app',
	cursor: 'https://cursor.com/marketplace/wordpress/wp-studio',
};

// Product names, so not translated. Codex plugins install in the ChatGPT app,
// which people know it by.
export const AGENT_APP_NAMES: Record< AgentAppId, string > = {
	'claude-code': 'Claude Code',
	codex: 'ChatGPT',
	cursor: 'Cursor',
	'grok-build': 'Grok Build',
};

export function isAgentAppId( value: unknown ): value is AgentAppId {
	return ( AGENT_APP_IDS as readonly unknown[] ).includes( value );
}
