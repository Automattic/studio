// What a bot may use, kept in the home as the Agents API's tool policy, so it stays with the bot.
// The browser uses this too.

/** The category of the tools that look at sites and files without changing them. */
export const READ_TOOLS_CATEGORY = 'studio-read';
/** The category of its memory, what the bots share, its automations and its skills. */
export const OWN_TOOLS_CATEGORY = 'studio-own';

/** Added to the name of a tool that can also change things: only its calls that look. */
export const READS_ONLY = ':read';

/**
 * Studio's tools as the Bots screen offers them. Tools that are no use apart share a choice.
 * `anything` marks the ones that can do whatever the others do, however few a bot has.
 */
export const BOT_TOOL_CHOICES = {
	memory: { group: 'own', tools: [ 'save_memory' ] },
	readKnowledge: { group: 'own', tools: [ 'read_knowledge' ] },
	saveKnowledge: { group: 'own', tools: [ 'save_knowledge' ] },
	automations: {
		group: 'own',
		tools: [
			'list_automations',
			'list_automation_sources',
			'save_automation',
			'change_automation',
		],
	},
	readFiles: { group: 'read', tools: [ 'Read', 'Grep', 'Glob', 'Ls' ] },
	readWordPress: { group: 'read', tools: [ `wp_cli${ READS_ONLY }` ] },
	listSites: {
		group: 'read',
		tools: [ 'site_list', 'site_info', 'site_connected_remote_sites', 'preview_list' ],
	},
	lookAtPages: {
		group: 'read',
		tools: [ `take_screenshot${ READS_ONLY }`, 'inspect_design', 'refresh_browser' ],
	},
	checkSpeed: { group: 'read', tools: [ 'need_for_speed' ] },
	checkSeo: { group: 'read', tools: [ 'rank_me_up' ] },
	searchChats: { group: 'read', tools: [ 'search_chats' ] },
	findDomains: { group: 'read', tools: [ 'domain_lookup' ] },
	changeFiles: { group: 'change', tools: [ 'Write', 'Edit' ], anything: true },
	runCommands: { group: 'change', tools: [ 'Bash' ], anything: true },
	changeWordPress: { group: 'change', tools: [ 'wp_cli' ], anything: true },
	designPages: {
		group: 'change',
		tools: [
			'scaffold_theme',
			'pick_design',
			'compose_sections',
			'present_design_options',
			'install_taxonomy_scripts',
			'take_screenshot',
			'validate_blocks',
			'design_models',
			'settle_brand',
			'paint_heroes',
			'paint_sections',
			'answer_design',
			'cut_pictures',
			'prepare_page',
			'check_page',
			'publish_page',
		],
	},
	generateImages: { group: 'change', tools: [ 'generate_images' ] },
	createSites: { group: 'change', tools: [ 'site_create', 'site_copy' ] },
	runSites: { group: 'change', tools: [ 'site_set', 'site_start', 'site_stop' ] },
	deleteSites: { group: 'change', tools: [ 'site_delete' ] },
	moveSites: { group: 'change', tools: [ 'site_import', 'site_export' ] },
	sharePreviews: {
		group: 'change',
		tools: [ 'preview_create', 'preview_update', 'preview_delete' ],
	},
	pushSites: { group: 'change', tools: [ 'site_push' ] },
	pullSites: { group: 'change', tools: [ 'site_pull' ] },
	changeLiveSites: { group: 'change', tools: [ 'wpcom_request' ] },
	changeDomains: { group: 'change', tools: [ 'domain_change' ] },
	saveSkills: { group: 'change', tools: [ 'save_skill' ] },
	askForNotes: { group: 'change', tools: [ 'open_annotation_browser' ] },
	offerChats: { group: 'change', tools: [ 'offer_new_chat' ] },
	sendFeedback: { group: 'change', tools: [ 'send_feedback' ] },
} satisfies Record<
	string,
	{ group: 'own' | 'read' | 'change'; tools: string[]; anything?: boolean }
>;
export type BotToolChoice = keyof typeof BOT_TOOL_CHOICES;

const toolsIn = ( group: 'own' | 'read' ) =>
	Object.values( BOT_TOOL_CHOICES ).flatMap( ( choice ) =>
		choice.group === group ? choice.tools : []
	);
export const OWN_TOOLS = toolsIn( 'own' );
export const READ_TOOLS = toolsIn( 'read' );

/** The choices that need no list. */
export const BOT_TOOL_ACCESS = [ 'all', 'read', 'chat' ] as const;
export type BotToolAccess = ( typeof BOT_TOOL_ACCESS )[ number ];
export const isBotToolAccess = ( value: string ): value is BotToolAccess =>
	( BOT_TOOL_ACCESS as readonly string[] ).includes( value );

/** The categories each choice allows. */
export const ACCESS_CATEGORIES = {
	read: [ OWN_TOOLS_CATEGORY, READ_TOOLS_CATEGORY ],
	chat: [ OWN_TOOLS_CATEGORY ],
};

export interface ToolPolicy {
	mode: 'allow' | 'deny';
	tools: string[];
	categories: string[];
}

const isListOfNames = ( value: unknown ): value is string[] =>
	Array.isArray( value ) && value.every( ( name ) => typeof name === 'string' );

/** A bot's tool policy, if it has one. One that can't be read allows nothing. */
export function parseToolPolicy( policy: unknown ): ToolPolicy | undefined {
	if ( policy === undefined || policy === null ) {
		return undefined;
	}
	const { mode, tools = [], categories = [] } = policy as Partial< ToolPolicy >;
	return ( mode === 'allow' || mode === 'deny' ) &&
		isListOfNames( tools ) &&
		isListOfNames( categories )
		? { mode, tools, categories }
		: { mode: 'allow', tools: [], categories: [] };
}

/** Which of the choices a policy is. None for one that was written elsewhere. */
export function getBotToolAccess( policy: unknown ): BotToolAccess | undefined {
	const parsed = parseToolPolicy( policy );
	if ( ! parsed ) {
		return 'all';
	}
	if ( parsed.mode === 'deny' || parsed.tools.some( ( name ) => name !== 'Skill' ) ) {
		return undefined;
	}
	const categories = [ ...parsed.categories ].sort().join();
	return ( [ 'read', 'chat' ] as const ).find(
		( access ) => [ ...ACCESS_CATEGORIES[ access ] ].sort().join() === categories
	);
}

/** The tools an `allow` policy names, with those of its categories. None for one that isn't a plain list. */
export function listPolicyTools( policy: unknown ): string[] | undefined {
	const parsed = parseToolPolicy( policy );
	const known: Record< string, string[] > = {
		[ OWN_TOOLS_CATEGORY ]: OWN_TOOLS,
		[ READ_TOOLS_CATEGORY ]: READ_TOOLS,
	};
	return parsed?.mode === 'allow' && parsed.categories.every( ( name ) => name in known )
		? [
				...new Set( [
					...parsed.categories.flatMap( ( name ) => known[ name ] ),
					...parsed.tools,
				] ),
		  ]
		: undefined;
}

/**
 * What the same choices are called on a live site, where a bot runs on the site's own computer with
 * Pi's tools, and has the tools of the site's plugins. A choice that isn't here has no use there, or
 * no tool yet.
 */
const LIVE_SITE_TOOLS: Partial< Record< BotToolChoice, string[] > > = {
	memory: [ 'agent_memory', 'agent_daily_memory' ],
	readKnowledge: [ 'wiki_search', 'wiki_read', 'wiki_list', 'wiki_tree' ],
	saveKnowledge: [
		'wiki_create',
		'wiki_update',
		'wiki_append',
		'wiki_patch',
		'wiki_replace_section',
		'wiki_upsert',
	],
	automations: [ 'schedule_message' ],
	readFiles: [ 'read', 'grep', 'find', 'ls' ],
	readWordPress: [ 'local_search', 'wordpress_post_reader' ],
	lookAtPages: [ 'web_fetch' ],
	changeFiles: [ 'write', 'edit' ],
	runCommands: [ 'bash' ],
	// WP-CLI is a command there.
	changeWordPress: [ 'bash' ],
	designPages: [ 'upsert_post', 'insert_content' ],
	generateImages: [ 'image_generation' ],
};

// Data Machine's category for everything the site's plugins can do that only reads.
const LIVE_SITE_READONLY_CATEGORY = 'readonly';

/**
 * A bot's tool policy for a live site, or none when it may use everything. It only names tools the
 * bot was given: a choice with some of its tools missing is left out, and so is every tool of a
 * policy this can't read. The tools of a site's plugins keep their names.
 */
export function getLiveSiteToolPolicy( policy: unknown ): ToolPolicy | undefined {
	const parsed = parseToolPolicy( policy );
	if ( ! parsed ) {
		return undefined;
	}
	const allowed = listPolicyTools( policy ) ?? [];
	const choices = Object.entries( BOT_TOOL_CHOICES ).filter( ( [ , { tools } ] ) =>
		tools.every( ( tool ) => allowed.includes( tool ) )
	);
	return {
		mode: 'allow',
		tools: [
			...new Set( [
				...choices.flatMap( ( [ id ] ) => LIVE_SITE_TOOLS[ id as BotToolChoice ] ?? [] ),
				...allowed.filter( ( tool ) => tool.includes( '/' ) ),
			] ),
		],
		categories:
			parsed.mode === 'allow' && parsed.categories.includes( READ_TOOLS_CATEGORY )
				? [ LIVE_SITE_READONLY_CATEGORY ]
				: [],
	};
}

/**
 * What a bot with limited tools can use here but not on a live site. None when that can't be told,
 * and then `getLiveSiteToolPolicy` leaves it no tools there.
 */
export function listToolsLeftBehind( policy: unknown ): BotToolChoice[] | undefined {
	if ( ! parseToolPolicy( policy ) ) {
		return [];
	}
	const allowed = listPolicyTools( policy );
	return (
		allowed &&
		( Object.keys( BOT_TOOL_CHOICES ) as BotToolChoice[] ).filter( ( id ) => {
			const tools: string[] = BOT_TOOL_CHOICES[ id ].tools;
			const has = ( tool: string ) => allowed.includes( tool );
			return tools.some( has ) && ! ( LIVE_SITE_TOOLS[ id ] && tools.every( has ) );
		} )
	);
}

// In a list of names, a whole category stands next to the tools.
const CATEGORY_PREFIX = 'category:';

/** The choices for a bot on a live site, by the names its tools have there. */
export const LIVE_SITE_TOOL_CHOICES = [
	...Object.entries( BOT_TOOL_CHOICES ).flatMap( ( [ key, choice ] ) => {
		const id = key as BotToolChoice;
		const tools = LIVE_SITE_TOOLS[ id ];
		// Running commands covers WP-CLI there.
		return tools && id !== 'changeWordPress'
			? [ { id, group: choice.group, tools, anything: 'anything' in choice } ]
			: [];
	} ),
	{
		id: 'readPlugins' as const,
		group: 'read' as const,
		tools: [ `${ CATEGORY_PREFIX }${ LIVE_SITE_READONLY_CATEGORY }` ],
		anything: false,
	},
];

/** The names a live bot's `allow` policy lists. None for one that isn't a plain list. */
export function listLivePolicyTools( policy: unknown ): string[] | undefined {
	const parsed = parseToolPolicy( policy );
	return parsed?.mode === 'allow'
		? [ ...parsed.tools, ...parsed.categories.map( ( name ) => `${ CATEGORY_PREFIX }${ name }` ) ]
		: undefined;
}

/** The policy that allows these names on a live site. */
export function toLivePolicy( names: string[] ): ToolPolicy {
	const isCategory = ( name: string ) => name.startsWith( CATEGORY_PREFIX );
	return {
		mode: 'allow',
		tools: names.filter( ( name ) => ! isCategory( name ) ),
		categories: names.filter( isCategory ).map( ( name ) => name.slice( CATEGORY_PREFIX.length ) ),
	};
}
