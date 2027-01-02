import { AGENT_APP_IDS, AGENT_APP_NAMES } from '@studio/common/lib/agent-apps';
import {
	EXPERIMENTAL_FEATURES,
	EXPERIMENTAL_FEATURE_IDS,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';
import {
	CircleHelpIcon,
	ClockIcon,
	InstructionsIcon,
	SettingsIcon,
	AppearanceIcon,
	CodeIcon,
	ExternalLinkIcon,
	FlagIcon,
	SparklesIcon,
	KeyboardIcon,
	EarthIcon,
	MapPinIcon,
	ModelsIcon,
	ShareIcon,
	SlidersVerticalIcon,
	SkillsIcon,
	TerminalIcon,
	UsageGaugeIcon,
	UsersIcon,
} from '@studio/ds/icons';
import {
	AI_PROVIDER_IDS,
	getProviderAccountLabel,
	getProvider,
	getProviderSites,
	SITES_PROVIDER_IDS,
	type ProviderId,
	needsHost,
} from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { getSiteConfirmationSettingLabel } from '@/data/site-confirmations';
import type { AgentAppId } from '@studio/common/lib/agent-apps';
import type { ComponentType } from 'react';

const STUDIO_SECTIONS = [
	'general',
	'appearance',
	'providers',
	'hosting',
	'usage',
	'bots',
	'automations',
	'sharing',
	'skills',
	'instructions',
	'mcp',
	'keyboard',
] as const;
const SITE_SECTIONS = [
	'site',
	'development',
	'site-skills',
	'site-instructions',
	'site-checkpoints',
] as const;

export type SettingsSectionId =
	| ( typeof STUDIO_SECTIONS )[ number ]
	| 'ai'
	| ( typeof SITE_SECTIONS )[ number ];
// What every bot shares shows inside Bots, where there are bots.
const BOTS_SECTIONS: SettingsSectionId[] = [ 'bots', 'automations', 'skills', 'instructions' ];

/** The section whose entry in the list leads to this one. */
export const getListedSection = (
	id: SettingsSectionId,
	{ bots }: SectionCapabilities
): SettingsSectionId => ( bots && BOTS_SECTIONS.includes( id ) ? 'bots' : id );

export type SettingsScope = 'studio' | 'site';

export const AVAILABLE_MODEL_PROVIDERS = 'available-model-providers';

// The setting of a model provider's connection: the ones people sign in to with a plan have a row
// of their own.
export function getProviderSettingId( provider: ProviderId, method?: string ) {
	return `${ method === 'chatgpt' || method === 'grok' ? method : provider }-provider`;
}

export function getAppSettingLabels() {
	return {
		codeEditor: __( 'Code editor' ),
		microphone: __( 'Microphone' ),
		speechModel: __( 'Speech model' ),
		browser: __( 'Browser' ),
		terminal: __( 'Terminal' ),
		resetAppearance: __( 'Reset appearance' ),
	};
}

const AI_PROVIDER_DISPLAY_ORDER: readonly ( typeof AI_PROVIDER_IDS )[ number ][] = [
	'wpcom',
	'openai',
];

export const SETTINGS_AI_PROVIDER_IDS = [
	...AI_PROVIDER_DISPLAY_ORDER,
	...AI_PROVIDER_IDS.filter( ( id ) => ! AI_PROVIDER_DISPLAY_ORDER.includes( id ) ),
];

const SETTINGS_SECTION_IDS: readonly SettingsSectionId[] = [
	...STUDIO_SECTIONS,
	...SITE_SECTIONS,
	'ai',
];

export function isSettingsSection( value: unknown ): value is SettingsSectionId {
	return ( SETTINGS_SECTION_IDS as readonly unknown[] ).includes( value );
}

export function isSiteSection( value: SettingsSectionId ) {
	return ( SITE_SECTIONS as readonly string[] ).includes( value );
}

type ExistingPaletteCommand = 'settings' | 'site-settings' | 'rename-site';
// Fold redundant rows into their section or an existing command; actions need a runtime handler.
type SettingPalette = 'navigate' | 'action' | 'section' | { command: ExistingPaletteCommand };

type Setting = {
	palette: SettingPalette;
	id?: string;
	title: string;
	description: string;
	icon?: SectionIcon;
	providerLogo?: { provider: ProviderId; method?: string };
	appIcon?: AgentAppId | ProviderId;
	aliases?: string[];
	// Shown only where the app can reach the user's computer, as a sign-in coming back to it or SSH do.
	loopbackOnly?: boolean;
	requiresAiProviderChoice?: boolean;
};

type SectionIcon = ComponentType< { className?: string } >;

export type Section = {
	command?: ExistingPaletteCommand;
	id: SettingsSectionId;
	label: string;
	icon: SectionIcon;
	settings: Setting[];
	aliases?: string[];
};

export const experimentalSettingId = ( id: ExperimentalFeatureId ) => `experimental-${ id }`;

const setting = (
	palette: SettingPalette,
	title: string,
	description = '',
	id?: string,
	icon?: SectionIcon
): Setting => ( {
	palette,
	id,
	title,
	description,
	icon,
} );

export function getAgentAppDescription( id: AgentAppId ): string {
	switch ( id ) {
		case 'claude-code':
			return __( 'Anthropic’s AI coding agent.' );
		case 'codex':
			return __( 'OpenAI’s coding agent in the ChatGPT app.' );
		case 'cursor':
			return __( 'A code editor with a built-in AI agent.' );
		case 'grok-build':
			return __( 'A coding agent that runs in your terminal.' );
	}
}

function getStudioSections(
	signedIn: boolean,
	experimentalFeatures: readonly ExperimentalFeatureId[] = EXPERIMENTAL_FEATURE_IDS,
	voiceInput = false
): Section[] {
	const labels = getAppSettingLabels();
	const previewSettings = [
		{
			...setting(
				'section',
				__( 'Preview links' ),
				__( 'Share a temporary copy of your local site with anyone.' ),
				'preview-sites'
			),
			aliases: [ __( 'Snapshots' ), __( 'Sharing previews on WordPress.com' ) ],
		},
		setting(
			'navigate',
			__( 'Preview sites' ),
			__( 'Track your preview site usage.' ),
			'preview-site-usage'
		),
		setting( 'section', __( 'Live previews' ) ),
	];
	const sections: Section[] = [
		{
			command: 'settings',
			id: 'general',
			label: __( 'General' ),
			icon: SettingsIcon,
			settings: [
				setting( 'section', __( 'WordPress.com account' ), '', 'wpcom-account' ),
				{
					...setting(
						'navigate',
						__( 'Default site folder' ),
						__( 'The folder where WordPress Studio creates new sites.' ),
						'default-directory'
					),
					aliases: [ __( 'Default directory' ) ],
				},
				setting(
					'navigate',
					__( 'Language' ),
					__( 'Default language for WordPress Studio.' ),
					'language',
					EarthIcon
				),
				{
					...setting(
						'navigate',
						__( 'Save checkpoints automatically' ),
						__( 'Save each site before a chat message, a pull or an import, so you can go back.' ),
						'checkpoints-enabled'
					),
					aliases: [ __( 'Checkpoints' ), __( 'Restore' ), __( 'Rollback' ) ],
				},
				{
					...setting(
						'navigate',
						labels.codeEditor,
						__( 'The default code editor for your sites.' ),
						'code-editor',
						CodeIcon
					),
					aliases: [ __( 'Default code editor' ) ],
				},
				{
					...setting(
						'navigate',
						labels.browser,
						__( 'WordPress Studio opens sites in this browser.' ),
						'browser'
					),
					aliases: [ __( 'Default browser' ) ],
				},
				{
					...setting(
						'navigate',
						labels.terminal,
						__( 'The default terminal for your sites.' ),
						'terminal',
						TerminalIcon
					),
					aliases: [ __( 'Default terminal app' ) ],
				},
				{
					...setting(
						'action',
						__( 'Help improve WordPress Studio' ),
						__(
							'Share usage statistics about the features you use. When you’re signed in to WordPress.com, these statistics are linked to your account.'
						),
						'usage-statistics'
					),
					aliases: [
						__( 'Share usage statistics' ),
						__( 'Improve WordPress Studio for everyone' ),
					],
				},
				setting(
					'navigate',
					__( 'When WordPress Studio quits' ),
					__( 'Choose what happens to running sites when you quit WordPress Studio.' ),
					'quit-behavior'
				),
				{
					...setting(
						'navigate',
						__( 'Start the site when you send a message' ),
						__( 'Automatically start stopped sites when you send a chat message.' ),
						'auto-start-site'
					),
					aliases: [ __( 'Auto-start' ), __( 'Start site when sending a prompt' ) ],
				},
				{
					...setting(
						'action',
						__( 'Show chat when a site starts' ),
						'',
						'open-chat-on-site-start'
					),
					aliases: [ __( 'Start sites with chat' ) ],
				},
				setting(
					'navigate',
					__( 'While the agent is working' ),
					__( 'Queue a new task or steer the current one.' ),
					'follow-up-behavior'
				),
				{
					...setting(
						'navigate',
						getSiteConfirmationSettingLabel(),
						__( 'Choose when WordPress Studio asks for approval in chats.' ),
						'site-confirmations'
					),
					aliases: [
						__( 'Confirming site changes' ),
						__( 'Site confirmations' ),
						__( 'Skip confirmations' ),
						__( 'Ask for approval' ),
						__( 'Approve for me' ),
					],
				},
				setting( 'navigate', __( 'Confirm before archiving chats' ), '', 'confirm-chat-archive' ),
				{
					...setting(
						'action',
						__( 'Hide WordPress admin bar by default' ),
						__( 'Change this for individual local sites in Browser options.' ),
						'hide-frontend-admin-bar'
					),
					aliases: [ __( 'Hide admin bar' ) ],
				},
				setting(
					'action',
					__( 'Show recent chats' ),
					__( 'Show recent chats in the sidebar.' ),
					'show-recent-chats'
				),
				{
					...setting(
						'action',
						__( 'Keep one site expanded at a time' ),
						__( 'Opening each site closes all others.' ),
						'collapse-sidebar-groups'
					),
					aliases: [ __( 'Collapse sidebar groups' ) ],
				},
				{
					...setting(
						'action',
						__( 'Send annotations together' ),
						__( 'Annotations stay in the composer until you send them.' ),
						'batch-notes'
					),
					aliases: [ __( 'Batch notes' ) ],
				},
				{
					...setting(
						'action',
						__( 'Suggest your next message' ),
						__( 'Press Tab in the composer to use the suggestion.' ),
						'prompt-suggestions'
					),
					aliases: [ __( 'Prompt suggestions' ) ],
				},
				setting(
					'action',
					__( 'Reset interface' ),
					__( 'Restore default panel widths, theme, colors, and interface settings.' ),
					'reset-interface'
				),
				{
					...setting(
						'navigate',
						__( 'Enable the CLI in your terminal' ),
						__( 'Manage sites and run WP-CLI from your terminal.' ),
						'studio-cli'
					),
					aliases: [ __( 'WordPress Studio CLI for terminal' ) ],
				},
				...experimentalFeatures.map( ( id ) => ( {
					...setting(
						'navigate',
						EXPERIMENTAL_FEATURES[ id ].name(),
						EXPERIMENTAL_FEATURES[ id ].description(),
						experimentalSettingId( id )
					),
					aliases: [
						__( 'Experimental' ),
						...( id === 'voiceInput' ? [ __( 'Dictation' ) ] : [] ),
					],
				} ) ),
				...( voiceInput
					? [
							{
								...setting( 'navigate', labels.microphone, '', 'microphone' ),
								aliases: [ __( 'Voice input' ), __( 'Dictation' ) ],
							},
							{
								...setting( 'navigate', labels.speechModel, '', 'speech-model' ),
								aliases: [ __( 'Voice input' ), __( 'Dictation' ), 'Whisper', 'Parakeet' ],
							},
					  ]
					: [] ),
				setting(
					'action',
					__( 'Documentation' ),
					__( 'Guides for building and managing sites with WordPress Studio.' ),
					'documentation',
					CircleHelpIcon
				),
				setting(
					'action',
					__( 'Report an issue on GitHub' ),
					__( 'Report a bug or request a feature.' ),
					'report-issue',
					ExternalLinkIcon
				),
			],
		},
		{
			id: 'appearance',
			label: __( 'Appearance' ),
			icon: AppearanceIcon,
			settings: [
				{
					...setting( 'navigate', __( 'Interface theme' ), '', 'theme' ),
					aliases: [ __( 'Light' ), __( 'Dark' ), __( 'System' ) ],
				},
				{
					...setting( 'navigate', __( 'Accent color' ), '', 'color' ),
					aliases: [ __( 'Colour' ), __( 'Change color' ) ],
				},
				setting(
					'navigate',
					__( 'Tint intensity' ),
					__( 'Adjust the strength of the color tint.' ),
					'intensity'
				),
				setting(
					'navigate',
					__( 'Contrast' ),
					__( 'Increase separation between surfaces.' ),
					'contrast'
				),
				setting(
					'action',
					labels.resetAppearance,
					__( 'Reset the theme, accent color, intensity, and contrast.' ),
					'reset-appearance'
				),
			],
		},
		{
			id: 'providers',
			label: __( 'Models' ),
			aliases: [
				__( 'Pinned models' ),
				__( 'Effort' ),
				__( 'Model providers' ),
				__( 'AI providers' ),
				__( 'Providers' ),
				__( 'Connect provider' ),
				__( 'Connect' ),
			],
			icon: ModelsIcon,
			settings: [
				{
					...setting( 'navigate', __( 'Chat provider' ), '', 'default-provider' ),
					requiresAiProviderChoice: true,
					aliases: [
						__( 'Default chat provider' ),
						__( 'Default AI provider' ),
						__( 'Default provider' ),
						__( 'New chats' ),
					],
				},
				{
					...setting( 'navigate', __( 'Image generation provider' ), '', 'default-image-provider' ),
					requiresAiProviderChoice: true,
					aliases: [
						__( 'Default image generation provider' ),
						__( 'Image generation' ),
						__( 'Default image provider' ),
					],
				},
				setting(
					'navigate',
					__( 'Available model providers' ),
					__( 'Connect a provider to use its models in chat.' ),
					AVAILABLE_MODEL_PROVIDERS
				),
				{
					...setting(
						'navigate',
						__( 'ChatGPT' ),
						__( 'Use your ChatGPT plan.' ),
						'chatgpt-provider'
					),
					providerLogo: { provider: 'openai', method: 'chatgpt' },
					loopbackOnly: true,
				},
				{
					...setting(
						'navigate',
						__( 'Grok Build' ),
						__( 'Use your Grok Build subscription.' ),
						'grok-provider'
					),
					providerLogo: { provider: 'xai', method: 'grok' },
					loopbackOnly: true,
				},
				...SETTINGS_AI_PROVIDER_IDS.map( ( id ) => {
					const { label, description, account } = getProvider( id );
					return {
						...setting(
							'navigate',
							id === 'openai' || id === 'xai' ? getProviderAccountLabel( id, 'api-key' ) : label,
							id === 'openai'
								? __( 'Use an OpenAI API key.' )
								: id === 'xai'
								? __( 'Use an xAI API key.' )
								: description?.() ?? __( 'Start building with free AI credits.' ),
							`${ id }-provider`
						),
						providerLogo: { provider: id },
						aliases: account?.methods.some( ( method ) => method.id === 'api-key' )
							? [ __( 'API key' ) ]
							: undefined,
						loopbackOnly: account?.methods.every( needsHost ),
					};
				} ),
			],
		},
		{
			id: 'bots',
			label: __( 'Bots' ),
			icon: UsersIcon,
			settings: [
				setting(
					'navigate',
					__( 'Add bot' ),
					__( 'Give a bot a name and a job, then mention it in a chat.' ),
					'add-bot'
				),
			],
		},
		{
			id: 'automations',
			label: __( 'Automations' ),
			icon: ClockIcon,
			settings: [],
		},
		{
			id: 'hosting',
			label: __( 'Hosting' ),
			aliases: [ __( 'Hosting providers' ), __( 'Hosts' ) ],
			icon: MapPinIcon,
			settings: [
				{
					...setting(
						'navigate',
						__( 'Default hosting provider' ),
						'',
						'default-hosting-provider'
					),
					aliases: [ __( 'Publishing' ) ],
				},
				...SITES_PROVIDER_IDS.map( ( id ) => {
					const { label, description } = getProvider( id );
					return {
						...setting(
							'navigate',
							id === 'wpcom' ? __( 'WordPress.com hosting' ) : label,
							description?.() ??
								__( 'Publish new sites or update existing ones on WordPress.com or Pressable.' ),
							hostingSettingId( id )
						),
						appIcon: id,
						providerLogo: { provider: id },
						loopbackOnly: getProviderSites( id ).connect?.hostOnly,
					};
				} ),
			],
		},
		{
			id: 'usage',
			label: __( 'Usage' ),
			aliases: [ __( 'AI credits' ) ],
			icon: UsageGaugeIcon,
			settings: [
				{
					...setting(
						'section',
						__( 'WordPress.com AI' ),
						__( 'Use AI credits to build sites, shape content, and refine your design.' ),
						'ai-credits'
					),
					aliases: [ __( 'Credit balance' ) ],
				},
				setting(
					'navigate',
					__( 'Add credits' ),
					__( 'Get more WordPress.com AI credits to keep building.' ),
					'add-credits'
				),
			],
		},
		{
			id: 'sharing',
			label: __( 'Previews' ),
			aliases: [
				__( 'Sharing' ),
				...( signedIn
					? []
					: previewSettings.flatMap( ( { title, aliases } ) => [ title, ...( aliases ?? [] ) ] ) ),
			],
			icon: ShareIcon,
			settings: signedIn ? previewSettings : [],
		},
		{
			id: 'skills',
			label: __( 'Skills' ),
			icon: SkillsIcon,
			settings: [
				setting(
					'section',
					__( 'Skills for all sites' ),
					__( 'Agents use these skills in any site’s chat.' ),
					'global-skills'
				),
			],
		},
		{
			id: 'instructions',
			label: __( 'Instructions' ),
			icon: InstructionsIcon,
			settings: [
				{
					...setting(
						'section',
						__( 'Use custom instructions' ),
						__(
							'Set coding standards, preferred tools, and response style for new chats across all sites.'
						),
						'agent-instructions'
					),
					aliases: [ __( 'Agent instructions' ) ],
				},
			],
		},
		{
			id: 'mcp',
			label: __( 'AI apps' ),
			icon: SparklesIcon,
			settings: [
				{
					...setting(
						'section',
						__( 'Use WordPress Studio from your AI apps' ),
						__(
							'Use your preferred AI app to create sites, make changes, and check your work. Install the WordPress Studio plugin to give it access to your local sites.'
						),
						'external-ai-apps'
					),
					aliases: [
						'MCP',
						__( 'Agent apps' ),
						__( 'Agents' ),
						__( 'External AI apps' ),
						__( 'Plugins' ),
					],
				},
				...AGENT_APP_IDS.map( ( id ) => ( {
					...setting(
						'navigate',
						AGENT_APP_NAMES[ id ],
						getAgentAppDescription( id ),
						`agent-app-${ id }`
					),
					appIcon: id,
					aliases: id === 'codex' ? [ 'Codex' ] : undefined,
				} ) ),
				setting(
					'navigate',
					__( 'Manual MCP setup' ),
					__( 'Install the WordPress Studio CLI and configure MCP for another app.' ),
					'mcp-server'
				),
			],
		},
		{
			id: 'keyboard',
			label: __( 'Keyboard' ),
			icon: KeyboardIcon,
			settings: [],
			aliases: [ __( 'Keyboard shortcuts' ) ],
		},
	];
	return sections.filter( ( section ) => signedIn || section.id !== 'usage' );
}

function getSiteSections(): Section[] {
	return [
		{
			command: 'site-settings',
			id: 'site',
			label: __( 'General' ),
			aliases: [ __( 'Site settings' ) ],
			icon: SlidersVerticalIcon,
			settings: [
				setting(
					{ command: 'rename-site' },
					__( 'Site name' ),
					__( 'Name shown in WordPress Studio.' ),
					'site-name'
				),
				{
					...setting( 'navigate', __( 'Site folder' ), '', 'site-folder' ),
					aliases: [ __( 'Local path' ) ],
				},
				{
					...setting( 'navigate', __( 'WordPress version' ), '', 'wordpress-version' ),
					aliases: [ __( 'Automatic updates' ), __( 'Auto-update' ) ],
				},
				setting(
					'navigate',
					__( 'Port' ),
					__( 'The local port assigned to this site.' ),
					'site-port'
				),
				setting(
					'navigate',
					__( 'Use custom domain' ),
					__( 'Use a local address like my-site.local.' ),
					'custom-domain'
				),
				setting(
					'navigate',
					__( 'Enable HTTPS' ),
					__( 'Test features that require HTTPS and catch issues before your site goes live.' ),
					'https'
				),
				setting(
					'navigate',
					__( 'Username' ),
					__( 'The username used to log in to WordPress Admin.' ),
					'username'
				),
				setting(
					'navigate',
					__( 'Password' ),
					__( 'The password used to log in to WordPress Admin.' ),
					'password'
				),
				setting(
					'navigate',
					__( 'Email' ),
					__( 'The email address used to log in to WordPress Admin.' ),
					'email'
				),
			],
		},
		{
			id: 'development',
			label: __( 'Development' ),
			aliases: [ __( 'Debugging' ), __( 'Debug' ) ],
			icon: CodeIcon,
			settings: [
				setting(
					'navigate',
					__( 'Environment' ),
					__( 'Sets the value returned by wp_get_environment_type().' ),
					'environment'
				),
				setting(
					'navigate',
					__( 'PHP version' ),
					__( 'The PHP version used to run WordPress on this site.' ),
					'php-version'
				),
				setting(
					'navigate',
					__( 'File access' ),
					__(
						'Choose whether this site can access only its own folder or other files on your computer.'
					),
					'file-access'
				),
				setting(
					'navigate',
					__( 'Xdebug' ),
					__( 'Connect a debugger to inspect PHP execution.' ),
					'xdebug'
				),
				setting(
					'navigate',
					__( 'Debug log' ),
					__( 'Write PHP errors to wp-content/debug.log.' ),
					'debug-log'
				),
				setting(
					'navigate',
					__( 'Script debugging' ),
					__( 'Load unminified WordPress JavaScript and CSS for easier debugging.' ),
					'script-debugging'
				),
				setting(
					'navigate',
					__( 'Show errors in browser' ),
					__( 'Display PHP errors, warnings, and notices.' ),
					'show-errors'
				),
			],
		},
		{
			id: 'site-skills',
			label: __( 'Skills' ),
			icon: SkillsIcon,
			settings: [ setting( 'section', __( 'Skills on this site' ), '', 'site-wordpress-skills' ) ],
		},
		{
			id: 'site-instructions',
			label: __( 'Instructions' ),
			icon: InstructionsIcon,
			settings: [
				setting( 'section', __( 'Instructions on this site' ), '', 'site-agent-instructions' ),
			],
		},
		{
			id: 'site-checkpoints',
			label: __( 'Checkpoints' ),
			aliases: [ __( 'Restore' ), __( 'Rollback' ), __( 'Undo changes' ) ],
			icon: FlagIcon,
			settings: [
				setting(
					'navigate',
					__( 'Save checkpoints automatically' ),
					__( 'Save this site before a chat message, a pull or an import.' ),
					'site-checkpoints-enabled'
				),
				setting( 'section', __( 'Saved checkpoints' ), '', 'site-checkpoint-list' ),
			],
		},
	];
}

// Local sites, provider accounts and integrations available on the user’s computer.
const LOCAL_MACHINE_IDS = new Set( [
	'code-editor',
	'browser',
	'terminal',
	'default-directory',
	'site-folder',
	'wordpress-version',
	'quit-behavior',
	'mcp',
	'custom-domain',
	'site-port',
	'https',
	'xdebug',
	'hosting',
	'sharing',
	'default-provider',
	'default-image-provider',
	AVAILABLE_MODEL_PROVIDERS,
	'chatgpt-provider',
	'grok-provider',
	...SETTINGS_AI_PROVIDER_IDS.map( ( id ) => `${ id }-provider` ),
	...EXPERIMENTAL_FEATURE_IDS.map( experimentalSettingId ),
	'microphone',
	'speech-model',
] );

const CHECKPOINT_IDS = new Set( [
	'site-checkpoints',
	'checkpoints-enabled',
	'site-checkpoints-enabled',
] );

export interface SectionCapabilities {
	signedIn?: boolean;
	hasAiProviderChoice?: boolean;
	localMachine?: boolean;
	loopbackSignIn?: boolean;
	// The host keeps the user's skills for all sites.
	globalSkills?: boolean;
	// The host saves and restores sites' checkpoints.
	checkpoints?: boolean;
	// The current site runs on MySQL, which checkpoints don't support yet.
	siteOnMysql?: boolean;
	// Chats can have several bots, so there's a place to add them.
	bots?: boolean;
	chatArchivePreference?: boolean;
	followUpPreference?: boolean;
	// The experimental features the host offers; the others are left out.
	experimentalFeatures?: Partial< Record< ExperimentalFeatureId, boolean > >;
}

export function getSections(
	scope: SettingsScope,
	{
		signedIn = true,
		hasAiProviderChoice = true,
		localMachine = true,
		loopbackSignIn = true,
		globalSkills = true,
		checkpoints = true,
		siteOnMysql = false,
		bots = false,
		chatArchivePreference = true,
		followUpPreference = true,
		experimentalFeatures = {},
	}: SectionCapabilities = {}
): Section[] {
	const sections =
		scope === 'studio'
			? getStudioSections(
					signedIn,
					EXPERIMENTAL_FEATURE_IDS.filter( ( id ) => id in experimentalFeatures ),
					experimentalFeatures.voiceInput
			  )
			: getSiteSections();
	if (
		hasAiProviderChoice &&
		localMachine &&
		loopbackSignIn &&
		globalSkills &&
		checkpoints &&
		! siteOnMysql &&
		bots &&
		followUpPreference &&
		chatArchivePreference
	) {
		return sections;
	}
	const shown = ( id = '' ) =>
		( localMachine || ! LOCAL_MACHINE_IDS.has( id ) ) &&
		( globalSkills || id !== 'skills' ) &&
		( bots || ( id !== 'bots' && id !== 'automations' ) ) &&
		( checkpoints || ! CHECKPOINT_IDS.has( id ) ) &&
		! ( siteOnMysql && id.startsWith( 'site-checkpoints' ) ) &&
		( followUpPreference || id !== 'follow-up-behavior' ) &&
		( chatArchivePreference || id !== 'confirm-chat-archive' );
	return sections
		.filter( ( section ) => shown( section.id ) )
		.map( ( section ) => ( {
			...section,
			settings: section.settings.filter(
				( entry ) =>
					shown( entry.id ) &&
					( loopbackSignIn || ! entry.loopbackOnly ) &&
					( hasAiProviderChoice || ! entry.requiresAiProviderChoice )
			),
		} ) );
}

/** Alternate names for existing commands that already own a settings destination. */
export function getSettingsCommandAliases( scope: SettingsScope, command: ExistingPaletteCommand ) {
	return getSections( scope ).flatMap( ( section ) => [
		...( section.command === command ? [ section.label, ...( section.aliases ?? [] ) ] : [] ),
		...section.settings.flatMap( ( entry ) =>
			typeof entry.palette === 'object' && entry.palette.command === command
				? [ entry.title, ...( entry.aliases ?? [] ) ]
				: []
		),
	] );
}

// Stable row targets; only WordPress Studio settings expose copyable links.
export function findSettingId(
	title: string,
	scope: SettingsScope = 'studio'
): string | undefined {
	if ( scope === 'studio' ) {
		if ( title === __( 'Hosting' ) || title === __( 'Hosting providers' ) )
			return 'hosting-providers';
		if ( title === __( 'Models' ) || title === __( 'Model providers' ) ) return 'ai-providers';
	}
	return getSections( scope )
		.flatMap( ( section ) => section.settings )
		.find( ( entry ) => entry.title === title )?.id;
}

function hostingSettingId( provider: ( typeof SITES_PROVIDER_IDS )[ number ] ) {
	return provider === 'wpcom' ? 'wpcom-hosting' : `${ provider }-provider`;
}

// Where a settings link opens. An id this version doesn't know opens General,
// and the dialog reports it.
export function resolveSettingsLink( id: string ): SettingsSectionId {
	if ( id === 'ai-providers' ) return 'providers';
	if ( id === 'hosting-providers' ) return 'hosting';
	return (
		getStudioSections( true ).find( ( section ) =>
			section.settings.some( ( entry ) => entry.id === id )
		)?.id ?? 'general'
	);
}

export type SearchResult = { scope: SettingsScope; section: Section; setting?: Setting };

/**
 * Settings whose title, description or aliases have every word of `query`: exact title
 * matches first, then title matches, then description matches, each with the
 * current scope ahead of the other.
 */
export function searchSettings(
	query: string,
	scope: SettingsScope,
	{ hasSite, ...capabilities }: SectionCapabilities & { hasSite: boolean }
): SearchResult[] {
	const words = query.trim().toLocaleLowerCase().split( /\s+/ ).filter( Boolean );
	if ( ! words.length ) {
		return [];
	}
	const phrase = words.join( ' ' );
	const scopes: SettingsScope[] = hasSite
		? [ scope, scope === 'site' ? 'studio' : 'site' ]
		: [ 'studio' ];
	const rank = ( entry: Setting ) => {
		const lower = entry.title.toLocaleLowerCase();
		if ( lower === phrase ) return 0;
		if ( entry.aliases?.some( ( alias ) => alias.toLocaleLowerCase() === phrase ) ) return 1;
		return words.every( ( word ) => lower.includes( word ) ) ? 2 : 3;
	};
	return scopes
		.flatMap( ( candidate, scopeIndex ) =>
			getSections( candidate, capabilities ).flatMap( ( section ) =>
				[
					{ ...setting( 'navigate', section.label ), aliases: section.aliases },
					...section.settings,
				]
					.filter( ( entry ) =>
						words.every( ( word ) =>
							[ entry.title, entry.description, ...( entry.aliases ?? [] ) ]
								.join( ' ' )
								.toLocaleLowerCase()
								.includes( word )
						)
					)
					.map( ( entry ) => ( {
						result: {
							scope: candidate,
							section,
							setting: entry.title === section.label && ! entry.id ? undefined : entry,
						},
						order: rank( entry ) * 2 + scopeIndex,
					} ) )
			)
		)
		.sort( ( a, b ) => a.order - b.order )
		.map( ( { result } ) => result );
}
