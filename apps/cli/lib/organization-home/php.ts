import { ACCESS_CATEGORIES } from '@studio/common/sites/bot-tools';

// The header each request to the home carries its secret in, and the one its answers are known by.
export const HOME_HEADER = 'X-Studio-Organization';

// How WordPress Studio talks to the home, in the home itself. It loads before the other plugins
// there, so it can turn away every request that isn't WordPress Studio's.
export const HOME_MU_PLUGIN = `<?php
// Written by WordPress Studio.
add_filter( 'agents_api_enable_default_conversation_store', static fn() => 'table' );
// The person's sites are elsewhere, so what Data Machine writes about this one would mislead the bots.
add_action( 'datamachine_memory_file_registered', static function ( $file ) {
	if ( 'SITE.md' === $file ) {
		DataMachine\\Engine\\AI\\MemoryFileRegistry::deregister( $file );
	}
} );
add_filter( 'datamachine_scaffold_content', static function ( $content, $file ) {
	return match ( $file ) {
		'MEMORY.md' => "# Agent Memory\\n\\n## Lessons Learned\\n\\n## Context\\n",
		'USER.md'   => "# User Profile\\n\\n## About\\n\\n## Preferences\\n\\n## Goals\\n",
		default     => $content,
	};
}, 5, 2 );
// Studio says when a due automation runs, and looking for jobs would slow the requests down.
defined( 'DISABLE_WP_CRON' ) || define( 'DISABLE_WP_CRON', true );

if ( 'cli' !== PHP_SAPI ) {
	$studio_server = json_decode( (string) file_get_contents( dirname( ABSPATH ) . '/server.json' ), true );
	if ( empty( $studio_server['secret'] ) || ! hash_equals( $studio_server['secret'], $_SERVER['HTTP_X_STUDIO_ORGANIZATION'] ?? '' ) ) {
		http_response_code( 404 );
		exit;
	}
	$input = json_decode( file_get_contents( 'php://input' ), true );
	// Schedules follow the person's clock. This is before Data Machine reads it.
	update_option( 'timezone_string', $input['timezone'] );
	// It leaves out flows on most requests.
	add_filter( 'datamachine_should_load_full_runtime', '__return_true' );
	add_action( 'wp_loaded', static function () use ( $input ) {
		$level = ob_get_level();
		ob_start();
		try {
			$answer = array( 'result' => match ( $input['do'] ) {
				'bots'   => studio_list_bots(),
				'save'   => studio_save_bot( $input ),
				'delete' => studio_delete_bot( $input['id'] ),
				'export' => studio_export_bot( $input['id'] ),
				'moved'  => studio_leave_out_bot( $input ),
				'memory' => studio_save_memory( $input ),
				'save-skill' => studio_save_bot_skill( $input ),
				'knowledge' => studio_dispatch_knowledge( $input ),
				'automations' => studio_change_automations( $input ),
				'turn'   => studio_take_turn( $input ),
				'members' => studio_chat_members( $input ),
				'channel' => studio_change_channel( $input ),
			} );
		} catch ( Throwable $error ) {
			$answer = array( 'error' => $error->getMessage() );
		}
		// Drops what plugins printed.
		while ( ob_get_level() > $level ) {
			ob_end_clean();
		}
		header( '${ HOME_HEADER }: 1' );
		wp_send_json( $answer );
	}, PHP_INT_MAX );
}

function studio_run( $ability, $input ) {
	$result = wp_get_ability( $ability )->execute( $input );
	if ( is_wp_error( $result ) ) {
		throw new Exception( $ability . ': ' . $result->get_error_message() );
	}
	return $result;
}

function studio_set_home_user() {
	$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
	wp_set_current_user( (int) ( $admins[0] ?? 0 ) );
}

function studio_get_agents() {
	studio_set_home_user();
	return array_column( studio_run( 'datamachine/list-agents', array() )['agents'] ?? array(), null, 'agent_slug' );
}

// Setup creates Studio's own agent, which isn't one of the home's bots. A bot that moved to a
// live site answers there, so it isn't one of the home's anymore. What it knew here is kept.
function studio_get_bots() {
	return array_diff_key( studio_get_agents(), array( 'studio' => 1 ), get_option( 'studio_moved_bots', array() ) );
}

function studio_change_channel( $input ) {
	studio_get_agents();
	$general = (string) get_option( 'studio_channel', '' );
	$channels = array();
	$cursor = 0;
	do {
		$page = studio_run( 'agents/list-channels', array( 'cursor' => $cursor, 'limit' => 100 ) );
		foreach ( $page['channels'] as $channel ) {
			$id = (string) $channel['id'];
			if ( $id !== $general && '' === $channel['connector'] && 'channel' === $channel['kind'] && null === $channel['parent_id'] ) {
				$channels[ $id ] = array( 'id' => $id, 'name' => $channel['name'] );
			}
		}
		$cursor = $page['next_cursor'];
	} while ( null !== $cursor );
	$id = $input['id'] ?? '';
	if ( 'rename' === $input['action'] && ! isset( $channels[ $id ] ) ) {
		throw new Exception( __( 'That channel is no longer available.' ) );
	}
	$description = array();
	if ( 'delete' === $input['action'] ) {
		foreach ( studio_get_automations() as $flow_id => $flow ) {
			if ( in_array( $flow['scheduling_config']['studio']['chat'], $input['chats'], true ) ) {
				studio_delete_automation( $flow_id );
			}
		}
		// Already gone when an earlier try stopped halfway.
		if ( isset( $channels[ $id ] ) ) {
			studio_run( 'agents/delete-channel', array( 'id' => (int) $id ) );
			unset( $channels[ $id ] );
		}
		$description['automations'] = studio_list_automations();
	} else {
		$settings = array( 'name' => $input['name'] );
		$channel = 'create' === $input['action']
			? studio_run( 'agents/create-channel', $settings + array( 'agent' => 'studio' ) )['channel']
			: studio_run( 'agents/update-channel', $settings + array( 'id' => (int) $id ) )['channel'];
		$id = (string) $channel['id'];
		$channels[ $id ] = array( 'id' => $id, 'name' => $channel['name'] );
		if ( 'create' === $input['action'] ) {
			$description['created'] = $channels[ $id ];
		}
	}
	ksort( $channels, SORT_NUMERIC );
	return $description + array( 'channels' => array_values( $channels ) );
}

// Resolves with the channel's id and each member's response policy.
function studio_sync_channel( $bots, $local_channel = '' ) {
	$channel = $local_channel ?: (string) get_option( 'studio_channel', '' );
	$defaults = array();
	if ( $local_channel ) {
		$defaults = studio_sync_channel( $bots )['policies'];
		$sites = get_option( 'studio_bot_sites', array() );
		$bots = array_filter( $bots, static fn( $bot ) => empty( $sites[ $bot['agent_slug'] ] ) );
	}
	if ( '' === $channel ) {
		// The agent a channel is created with answers every message that mentions no one.
		$channel = (string) studio_run( 'agents/create-channel', array( 'name' => 'General', 'agent' => 'studio' ) )['channel']['id'];
		update_option( 'studio_channel', $channel );
	}
	$scope    = array( 'type' => 'channel', 'id' => $channel );
	$rows = studio_run( 'agents/list-members', array( 'scope' => $scope ) )['members'];
	$policies = array_column( $rows, 'policy', 'member' );
	$overrides = array_column( $rows, 'overrides', 'member' );
	$known    = array_map( static fn( $bot ) => 'agent:' . $bot['agent_slug'], $bots );
	foreach ( array_diff( array_keys( $policies ), $known, array( 'agent:studio' ) ) as $gone ) {
		if ( str_starts_with( $gone, 'agent:' ) ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $gone, 'operation' => 'remove' ) );
		}
	}
	// Local channels inherit the organization's bot defaults; threads hold their own overrides.
	foreach ( $known as $member ) {
		$policy = $local_channel ? ( $defaults[ $member ] ?? array( 'respond' => 'mention', 'continue' => 'addressed' ) ) : ( $overrides[ $member ] ?? array( 'respond' => 'mention' ) );
		if ( 'mention' === ( $policy['respond'] ?? 'mention' ) && ! isset( $policy['continue'] ) ) {
			$policy['continue'] = 'addressed';
		}
		if ( $policy != ( $overrides[ $member ] ?? null ) ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member, 'operation' => 'set', 'policy' => $policy ) );
		}
		$policies[ $member ] = $policy + ( $policies[ $member ] ?? array() );
		$overrides[ $member ] = $policy;
	}
	return array( 'id' => $channel, 'policies' => $defaults ? $defaults + $policies : $policies, 'overrides' => $overrides );
}

// The sites whose chats a bot is in, by its slug. A bot in every chat isn't listed.
function studio_save_bot_sites( $slug, $sites ) {
	$saved = get_option( 'studio_bot_sites', array() );
	unset( $saved[ $slug ] );
	update_option( 'studio_bot_sites', $sites ? $saved + array( $slug => $sites ) : $saved );
}

function studio_read_config( $agent_id ) {
	return studio_run( 'datamachine/get-agent', array( 'agent_id' => $agent_id ) )['agent']['agent_config'] ?? array();
}

function studio_read_bot_model( $config ) {
	$model  = array( 'provider' => (string) ( $config['default_provider'] ?? '' ), 'model' => (string) ( $config['default_model'] ?? '' ) );
	$home   = DataMachine\\Core\\PluginSettings::getModelForMode( 'chat' );
	return $model + ( $home['provider'] && $home['model'] ? array( 'fallback' => $home ) : array() );
}

function studio_save_bot_config( $agent_id, $input ) {
	$config = studio_read_config( $agent_id );
	$model  = empty( $input['model'] ) ? array() : array( 'default_provider' => $input['provider'] ?? '', 'default_model' => $input['model'] );
	$wanted = $model + array_diff_key( $config, array( 'default_provider' => 1, 'default_model' => 1 ) );
	if ( isset( $input['tools'] ) ) {
		unset( $wanted['tool_policy'] );
		if ( 'all' !== $input['tools'] ) {
			$names = is_array( $input['tools'] ) ? $input['tools'] : array();
			$wanted['tool_policy'] = array( 'mode' => 'allow', 'tools' => $names, 'categories' => is_array( $input['tools'] ) ? array() : json_decode( '${ JSON.stringify(
				ACCESS_CATEGORIES
			) }', true )[ $input['tools'] ] );
		}
	}
	$skills = isset( $input['sharedSkills'] )
		? array( 'skill_policy' => array( 'mode' => 'explicit', 'allowed' => $input['sharedSkills'] ) )
		: array();
	if ( isset( $input['icon'] ) ) {
		unset( $wanted['icon_url'] );
		if ( '' !== $input['icon'] ) {
			$bytes = base64_decode( substr( $input['icon'], strlen( 'data:image/png;base64,' ) ), true );
			$image = $bytes ? getimagesizefromstring( $bytes ) : false;
			if ( ! $image || IMAGETYPE_PNG !== $image[2] || 64 !== $image[0] || 64 !== $image[1] ) {
				throw new Exception( __( 'Invalid bot picture.' ) );
			}
			$upload = wp_upload_bits( 'bot-' . wp_generate_uuid4() . '.png', null, $bytes );
			if ( $upload['error'] ) {
				throw new Exception( $upload['error'] );
			}
			$wanted['icon_url'] = $upload['url'];
		}
	}
	if ( $wanted != $config || $skills ) {
		studio_run( 'datamachine/update-agent', array( 'agent_id' => $agent_id, 'agent_config' => $wanted ) + $skills );
	}
}

function studio_own_skills( $agent_id ) {
	return studio_run( 'datamachine/list-agent-skills', array( 'agent' => (string) $agent_id ) )['own'];
}

function studio_read_bot_skills( $agent_id ) {
	return array_map( static function ( $skill ) use ( $agent_id ) {
		$read = studio_run( 'datamachine/get-agent-skill', array( 'agent' => (string) $agent_id, 'name' => $skill['name'] ) );
		return array_intersect_key( $read, array_flip( array( 'name', 'description', 'instructions' ) ) );
	}, studio_own_skills( $agent_id ) );
}

function studio_write_bot_skill( $agent_id, $skill ) {
	studio_run( 'datamachine/save-agent-skill', array( 'agent' => (string) $agent_id ) + $skill );
}

function studio_change_bot_skills( $agent_id, $input ) {
	$changes = $input['ownSkillChanges'] ?? array();
	foreach ( $changes['save'] ?? array() as $skill ) {
		studio_write_bot_skill( $agent_id, $skill );
	}
	if ( empty( $changes['remove'] ) ) {
		return;
	}
	$own = array_column( studio_own_skills( $agent_id ), 'name' );
	foreach ( array_intersect( $changes['remove'], $own ) as $name ) {
		studio_run( 'datamachine/delete-agent-skill', array( 'agent' => (string) $agent_id, 'name' => $name ) );
	}
}

function studio_save_bot_skill( $input ) {
	studio_write_bot_skill( studio_find_bot( $input['id'] )['agent_id'], $input['skill'] );
	return studio_list_bots();
}

// Which messages a member answers, as the Bots screen offers it.
function studio_read_answers( $policy ) {
	$rule = 'always' === $policy['respond'] ? trim( $policy['criteria'] ?? '' ) : '';
	return array( 'responsePolicy' => (object) $policy ) + ( '' === $rule ? array( 'answers' => $policy['respond'] ) : array( 'answers' => 'rule', 'rule' => $rule ) );
}

// All but the rules for every bot, which are the person's instructions: every chat gets those.
function studio_list_files( $agent_id ) {
	$files = studio_run( 'datamachine/list-injectable-memory-files', array( 'agent_id' => $agent_id, 'user_id' => get_current_user_id() ) )['files'] ?? array();
	return array_values( array_filter( $files, static fn( $file ) => 'RULES.md' !== $file['filename'] ) );
}

// Where the rules for every bot are. They start as the instructions the person wrote before.
function studio_get_rules_path() {
	$path  = ( new DataMachine\\Core\\FilesRepository\\DirectoryManager() )->get_shared_directory() . '/RULES.md';
	$rules = is_file( $path ) ? file_get_contents( $path ) : '';
	// Data Machine's starter text. A person who cleared theirs has an empty file.
	if ( ! is_file( $path ) || str_starts_with( $rules, "# Site Rules\\n\\nHow every agent on " ) ) {
		$written = dirname( ABSPATH, 2 ) . '/knowledge/instructions.md';
		wp_mkdir_p( dirname( $path ) );
		if ( false === file_put_contents( $path, is_file( $written ) ? file_get_contents( $written ) : '' ) ) {
			throw new Exception( 'The instructions could not be saved.' );
		}
	}
	return $path;
}

function studio_list_bots() {
	$bots     = studio_get_bots();
	$policies = studio_sync_channel( $bots )['policies'];
	$sites    = get_option( 'studio_bot_sites', array() );
	// The avatar as a data: URL, read from the uploads folder: only Studio can open the home, whose
	// port changes.
	$icon = static function ( $url ) {
		$uploads = wp_get_upload_dir();
		$base    = wp_parse_url( $uploads['baseurl'], PHP_URL_PATH ) . '/';
		$path    = (string) wp_parse_url( $url, PHP_URL_PATH );
		if ( ! str_starts_with( $path, $base ) || str_contains( $path, '..' ) ) {
			return '';
		}
		$file  = $uploads['basedir'] . '/' . substr( $path, strlen( $base ) );
		$type  = (string) wp_check_filetype( $file )['type'];
		$image = is_file( $file ) && filesize( $file ) <= 256 * KB_IN_BYTES ? file_get_contents( $file ) : '';
		return str_starts_with( $type, 'image/' ) && $image ? "data:$type;base64," . base64_encode( $image ) : '';
	};
	$listed = array_values( array_map( static function ( $bot ) use ( $icon, $policies, $sites ) {
		$files  = studio_list_files( $bot['agent_id'] );
		$config = studio_read_config( $bot['agent_id'] );
		return array(
			'id'    => $bot['agent_slug'],
			'name'  => $bot['agent_name'],
			'job'   => studio_read_instructions( $bot['agent_id'], 'Job' ),
			'icon'  => $icon( $config['icon_url'] ?? '' ),
			'files' => $files,
			'sharedSkills' => $config['datamachine_subagent']['skill_policy']['allowed'] ?? array(),
			'ownSkills' => studio_read_bot_skills( $bot['agent_id'] ),
		) + studio_read_bot_model( $config )
			+ studio_read_answers( $policies[ 'agent:' . $bot['agent_slug'] ] )
			+ ( empty( $config['tool_policy'] ) ? array() : array( 'toolPolicy' => $config['tool_policy'] ) )
			+ ( isset( $sites[ $bot['agent_slug'] ] ) ? array( 'sites' => $sites[ $bot['agent_slug'] ] ) : array() );
	}, $bots ) );
	// Studio's own agent follows its policy like the others.
	$studio = studio_get_agents()['studio'];
	// Data Machine's starter text says it manages this WordPress.
	if ( str_starts_with( studio_read_instructions( $studio['agent_id'], 'Identity' ), 'You are **' . $studio['agent_name'] . '**, an AI assistant managing' ) ) {
		studio_write_instructions( $studio['agent_id'], 'Identity', 'WordPress Studio gives you your instructions. What this file says adds to them.' );
	}
	$config = studio_read_config( $studio['agent_id'] );
	$skills = $config['datamachine_subagent']['skill_policy']['allowed'] ?? null;
	$listed[] = array( 'id' => 'studio', 'name' => 'WordPress Studio', 'files' => studio_list_files( $studio['agent_id'] ), 'rules' => studio_get_rules_path() )
		+ studio_read_bot_model( $config )
		+ ( is_array( $skills ) ? array( 'sharedSkills' => $skills ) : array() )
		+ studio_read_answers( $policies['agent:studio'] );
	return $listed;
}

// A bot's job is a section of its instructions, so it can be read and changed there too. A bot that
// came from elsewhere may not have one.
function studio_read_instructions( $agent_id, $section ) {
	$read = wp_get_ability( 'datamachine/get-agent-memory' )->execute( array( 'agent_id' => $agent_id, 'file' => 'SOUL.md', 'section' => $section ) );
	return is_wp_error( $read ) ? '' : trim( (string) ( $read['content'] ?? '' ) );
}

function studio_write_instructions( $agent_id, $section, $content ) {
	studio_run( 'datamachine/update-agent-memory', array( 'agent_id' => $agent_id, 'file' => 'SOUL.md', 'section' => $section, 'content' => $content, 'mode' => 'set' ) );
}

function studio_introduce( $name ) {
	return 'You are **' . $name . '**.';
}

function studio_find_bot( $id ) {
	foreach ( studio_get_bots() as $bot ) {
		if ( $id === $bot['agent_slug'] ) {
			return $bot;
		}
	}
	throw new Exception( 'That bot is no longer there.' );
}

function studio_save_bot( $input ) {
	if ( array_key_exists( 'responsePolicy', $input ) || ! empty( $input['answers'] ) ) {
		$policy = array_key_exists( 'responsePolicy', $input )
			? ( $input['responsePolicy'] ?? ( 'studio' === $input['id'] ? array( 'respond' => 'always' ) : array( 'respond' => 'mention', 'continue' => 'addressed' ) ) )
			: ( 'rule' === $input['answers'] ? array( 'respond' => 'always', 'criteria' => $input['rule'] ) : array( 'respond' => $input['answers'] ) );
		if ( 'mention' === ( $policy['respond'] ?? '' ) && ! isset( $policy['continue'] ) ) {
			$policy['continue'] = 'addressed';
		}
		$explicit = get_option( 'studio_explicit_bot_defaults', array() );
		$explicit[ $input['id'] ] = ! array_key_exists( 'responsePolicy', $input ) || null !== $input['responsePolicy'];
		studio_run( 'agents/update-member', array(
			'scope'     => array( 'type' => 'channel', 'id' => studio_sync_channel( studio_get_bots() )['id'] ),
			'member'    => 'agent:' . $input['id'],
			'operation' => 'set',
			'policy'    => $policy,
		) );
		update_option( 'studio_explicit_bot_defaults', $explicit, false );
		return studio_list_bots();
	}
	if ( 'studio' === ( $input['id'] ?? '' ) ) {
		studio_save_bot_config( studio_get_agents()['studio']['agent_id'], array_diff_key( $input, array( 'icon' => 1 ) ) );
		return studio_list_bots();
	}
	if ( ! empty( $input['id'] ) ) {
		$bot = studio_find_bot( $input['id'] );
		if ( $input['name'] !== $bot['agent_name'] ) {
			studio_run( 'datamachine/update-agent', array( 'agent_id' => $bot['agent_id'], 'agent_name' => $input['name'] ) );
			// Its introduction follows, unless someone wrote their own.
			if ( studio_introduce( $bot['agent_name'] ) === studio_read_instructions( $bot['agent_id'], 'Identity' ) ) {
				studio_write_instructions( $bot['agent_id'], 'Identity', studio_introduce( $input['name'] ) );
			}
		}
		if ( studio_read_instructions( $bot['agent_id'], 'Job' ) !== $input['job'] ) {
			studio_write_instructions( $bot['agent_id'], 'Job', $input['job'] );
		}
		studio_change_bot_skills( $bot['agent_id'], $input );
		studio_save_bot_config( $bot['agent_id'], $input );
		studio_save_bot_sites( $input['id'], $input['sites'] ?? array() );
		return studio_list_bots();
	}
	// Studio's own agent and the bots that moved keep theirs. A name without Latin letters has no slug of its own.
	$taken = array_column( studio_get_agents(), 'agent_slug' );
	$base  = trim( substr( preg_replace( '/%[0-9a-f]{2}/', '', sanitize_title( $input['name'] ) ), 0, 40 ), '-' );
	$base  = '' === $base ? 'bot' : $base;
	$slug  = $base;
	for ( $number = 2; in_array( $slug, $taken, true ); $number++ ) {
		$slug = $base . '-' . $number;
	}
	$agent_id = studio_run( 'datamachine/create-agent', array( 'agent_slug' => $slug, 'agent_name' => $input['name'], 'owner_id' => get_current_user_id() ) )['agent_id'];
	try {
		studio_write_instructions( $agent_id, 'Identity', studio_introduce( $input['name'] ) );
		studio_write_instructions( $agent_id, 'Job', $input['job'] );
		studio_change_bot_skills( $agent_id, $input );
		studio_save_bot_config( $agent_id, $input );
		studio_save_bot_sites( $slug, $input['sites'] ?? array() );
	} catch ( Throwable $error ) {
		studio_delete_bot( $slug );
		throw $error;
	}
	return studio_list_bots();
}

// A bot changes its own files, never another's.
function studio_save_memory( $input ) {
	$bot = studio_get_agents()[ $input['id'] ] ?? null;
	if ( ! $bot ) {
		throw new Exception( 'That bot is no longer there.' );
	}
	studio_run( 'datamachine/update-agent-memory', array( 'agent_id' => $bot['agent_id'], 'user_id' => get_current_user_id() ) + array_intersect_key( $input, array_flip( array( 'file', 'section', 'content', 'mode' ) ) ) );
	return studio_list_bots();
}

// What the bots share is Intelligence's wiki.
function studio_run_wiki( $ability, $input ) {
	$result = studio_run( 'intelligence/wiki-' . $ability, $input );
	if ( empty( $result['success'] ) ) {
		throw new Exception( $result['message'] ?? 'The knowledge could not be reached.' );
	}
	return $result;
}

// Serialize writes from people and bots across PHP workers, including the version check.
function studio_dispatch_knowledge( $input ) {
	if ( in_array( $input['action'], array( 'list', 'read' ), true ) ) {
		return studio_use_knowledge( $input );
	}
	$lock = fopen( dirname( ABSPATH ) . '/knowledge-write.lock', 'c' );
	if ( ! $lock ) {
		throw new Exception( 'Could not lock Knowledge.' );
	}
	try {
		if ( ! flock( $lock, LOCK_EX ) ) {
			throw new Exception( 'Could not lock Knowledge.' );
		}
		return studio_use_knowledge( $input );
	} finally {
		fclose( $lock );
	}
}

function studio_knowledge_pages() {
	$pages = array();
	foreach ( get_posts( array( 'post_type' => 'wiki', 'post_status' => 'publish', 'numberposts' => -1, 'orderby' => 'title ID', 'order' => 'ASC', 'update_post_meta_cache' => false, 'update_post_term_cache' => false ) ) as $post ) {
		$pages[ $post->ID ] = array( 'id' => (int) $post->ID, 'title' => $post->post_title, 'parent' => (int) $post->post_parent );
	}
	foreach ( $pages as &$page ) {
		if ( ! isset( $pages[ $page['parent'] ] ) ) {
			$page['parent'] = 0;
		}
	}
	return $pages;
}

function studio_knowledge_path( $pages, $id ) {
	$path = array();
	while ( isset( $pages[ $id ] ) && ! isset( $path[ $id ] ) ) {
		$path[ $id ] = $pages[ $id ]['title'];
		$id = $pages[ $id ]['parent'];
	}
	return $path;
}

function studio_knowledge_children( $pages, $id ) {
	return array_values( array_filter( $pages, static fn( $page ) => $id === $page['parent'] ) );
}

function studio_knowledge_title_taken( $siblings, $title, $except ) {
	$fold = static fn( $text ) => function_exists( 'mb_strtolower' ) ? mb_strtolower( $text, 'UTF-8' ) : strtolower( $text );
	foreach ( $siblings as $sibling ) {
		if ( $sibling['id'] !== $except && $fold( $sibling['title'] ) === $fold( $title ) ) {
			return true;
		}
	}
	return false;
}

function studio_read_knowledge_page( $page, $pages, $by_bot ) {
	$post = get_post( $page['id'] );
	$details = studio_run_wiki( 'read', array( 'slug' => (string) $page['id'] ) )['article'];
	$editor = $details['last_editor'] ?? null;
	$modified = $details['modified'];
	// WordPress's modified date only has second precision.
	$version = hash( 'sha256', wp_json_encode( array( $modified, $page, $post->post_content, $editor ) ) );
	return $page + array(
		'content' => $post->post_content,
		'changed' => $by_bot ? $modified : $version,
		'changedBy' => $editor['bot']['label'] ?? ( $by_bot ? 'the user' : null ),
	) + ( $by_bot ? array(
		'inside' => implode( ' › ', array_reverse( studio_knowledge_path( $pages, $page['parent'] ) ) ),
		'children' => studio_knowledge_children( $pages, $page['id'] ),
	) : array( 'modified' => $modified ) );
}

function studio_delete_knowledge_page( $pages, $page, $choice ) {
	$id = $page['id'];
	$children = studio_knowledge_children( $pages, $id );
	if ( $children && ! in_array( $choice, array( 'keep', 'delete' ), true ) ) {
		return array( 'refused' => 'choose' );
	}
	if ( 'keep' === $choice ) {
		$siblings = studio_knowledge_children( $pages, $page['parent'] );
		$siblings = array_filter( $siblings, static fn( $sibling ) => $sibling['id'] !== $id );
		foreach ( $children as $child ) {
			if ( studio_knowledge_title_taken( $siblings, $child['title'], $child['id'] ) ) {
				return array( 'refused' => 'keep-taken' );
			}
			$siblings[] = $child;
		}
		foreach ( $children as $child ) {
			studio_run_wiki( 'move', array( 'slug' => (string) $child['id'], 'parent' => (string) $page['parent'] ) );
		}
	} elseif ( 'delete' === $choice ) {
		foreach ( $children as $child ) {
			studio_delete_knowledge_page( $pages, $child, 'delete' );
		}
	}
	studio_run_wiki( 'delete', array( 'slug' => (string) $id ) );
	return array( 'success' => true );
}

function studio_use_knowledge( $input ) {
	$by_bot = isset( $input['id'] );
	if ( $by_bot ) {
		studio_get_agents();
		// Site bots may not be registered in this WordPress, and Data Machine gives local bots other names.
		$agents = WP_Agents_Registry::get_instance();
		if ( $agents->is_registered( $input['id'] ) ) {
			$agents->unregister( $input['id'] );
		}
		$agents->register( $input['id'], array( 'label' => $input['name'] ) );
		add_filter( 'agents_api_execution_principal', static fn() => AgentsAPI\\AI\\WP_Agent_Execution_Principal::user_session( get_current_user_id(), $input['id'] ) );
	} else {
		studio_set_home_user();
	}
	$action = $input['action'];
	$id = $input['page'] ?? 0;
	$pages = studio_knowledge_pages();
	if ( 'list' === $action ) {
		$query = trim( $input['query'] ?? '' );
		if ( '' !== $query ) {
			$found = studio_run_wiki( 'search', array( 'query' => $query, 'limit' => 20 ) )['results'];
			$matches = array();
			foreach ( $found as $item ) {
				if ( isset( $pages[ $item['id'] ] ) ) {
					$page = $pages[ $item['id'] ];
					$matches[] = $page + array( 'inside' => implode( ' › ', array_reverse( studio_knowledge_path( $pages, $page['parent'] ) ) ), 'excerpt' => $item['snippet'] ?? '' );
				}
			}
			return array( 'pages' => $matches );
		}
		if ( ! $by_bot ) {
			return array( 'pages' => array_values( $pages ) );
		}
		// List in tree order so a capped list never has a page without the pages above it.
		$groups = array();
		foreach ( $pages as $page ) {
			$groups[ $page['parent'] ][] = $page;
		}
		$listed = array();
		$visit = static function ( $parent ) use ( &$visit, &$listed, $groups ) {
			foreach ( $groups[ $parent ] ?? array() as $page ) {
				if ( count( $listed ) >= 200 ) break;
				$listed[] = $page;
				$visit( $page['id'] );
			}
		};
		$visit( 0 );
		return array( 'pages' => $listed, 'more' => count( $pages ) > count( $listed ) );
	}
	if ( 'add' !== $action && ! isset( $pages[ $id ] ) ) {
		return array( 'refused' => 'gone' );
	}
	if ( 'read' === $action ) {
		return studio_read_knowledge_page( $pages[ $id ], $pages, $by_bot );
	}

	// Intelligence passes changed text unslashed. Use WP's original input, before block conversion or HTML filtering.
	// Unchanged text (on a move, rename or trash) is already slashed by WordPress.
	$write_text = false;
	$new_title = null;
	add_filter( 'wp_insert_post_data', static function ( $data, $post, $original ) use ( &$write_text, &$new_title ) {
		if ( 'wiki' !== $data['post_type'] ) {
			return $data;
		}
		if ( isset( $original['post_content'] ) ) {
			$data['post_content'] = $write_text ? wp_slash( $original['post_content'] ) : $original['post_content'];
		}
		if ( null !== $new_title ) {
			$data['post_title'] = wp_slash( $new_title );
		}
		return $data;
	}, PHP_INT_MAX, 3 );
	if ( 'delete' === $action ) {
		return studio_delete_knowledge_page( $pages, $pages[ $id ], $input['descendants'] ?? null );
	}
	$parent = $input['inside'] ?? ( $pages[ $id ]['parent'] ?? 0 );
	if ( $parent && ! isset( $pages[ $parent ] ) ) {
		return array( 'refused' => 'place-gone' );
	}
	if ( isset( studio_knowledge_path( $pages, $parent )[ $id ] ) ) {
		return array( 'refused' => 'cycle' );
	}
	$title = isset( $input['title'] ) ? trim( wp_strip_all_tags( $input['title'] ) ) : ( $pages[ $id ]['title'] ?? '' );
	if ( '' === $title ) {
		return array( 'refused' => 'title' );
	}
	if ( 'save' === $action && ! $by_bot && studio_read_knowledge_page( $pages[ $id ], $pages, false )['changed'] !== $input['changed'] ) {
		return array( 'refused' => 'changed' );
	}
	if ( ( 'add' === $action || $parent !== $pages[ $id ]['parent'] || $title !== $pages[ $id ]['title'] ) && studio_knowledge_title_taken( studio_knowledge_children( $pages, $parent ), $title, $id ) ) {
		return array( 'refused' => 'taken' );
	}
	if ( 'add' === $action && '' === trim( wp_strip_all_tags( $input['content'] ?? '' ) ) ) {
		return array( 'refused' => 'blank' );
	}

	if ( isset( $input['find'] ) && ( ! $id || ! isset( $input['content'] ) || '' === $input['find'] || 1 !== substr_count( get_post( $id )->post_content, $input['find'] ) ) ) {
		return array( 'refused' => 'match' );
	}

	$target = array( 'slug' => (string) $id );
	if ( 'add' === $action ) {
		$write_text = true;
		$new_title = $title;
		$saved = studio_run_wiki( 'create', array( 'title' => $title, 'content' => $input['content'], 'parent' => (string) $parent, 'status' => 'publish' ) );
	} else {
		$saved = array( 'article' => $pages[ $id ] );
		if ( 'move' === $action || isset( $input['inside'] ) ) {
			$saved = studio_run_wiki( 'move', $target + array( 'parent' => (string) $parent ) );
		}
		$write_text = isset( $input['content'] );
		if ( isset( $input['find'] ) ) {
			$saved = studio_run_wiki( 'patch', $target + array( 'find' => $input['find'], 'replace' => $input['content'] ) );
			$write_text = false;
		}
		$new_title = $title !== $pages[ $id ]['title'] ? $title : null;
		if ( $write_text || null !== $new_title ) {
			$saved = studio_run_wiki( 'update', $target + ( null !== $new_title ? array( 'title' => $new_title ) : array() ) + ( $write_text ? array( 'content' => $input['content'] ) : array() ) );
		}
	}
	return array( 'id' => $saved['article']['id'], 'title' => $saved['article']['title'] );
}

function studio_delete_bot( $id ) {
	$bot = studio_find_bot( $id );
	foreach ( studio_get_bot_automations( $id ) as $flow_id => $flow ) {
		studio_delete_automation( $flow_id );
	}
	studio_run( 'datamachine/delete-agent', array( 'agent_id' => $bot['agent_id'], 'delete_files' => true ) );
	// A later bot can get the same slug.
	studio_save_bot_sites( $id, array() );
	return studio_list_bots();
}

function studio_get_bot_automations( $id ) {
	return array_filter( studio_get_automations(), static fn( $flow ) => $id === $flow['sends']['agent'] );
}

function studio_is_on( $flow ) {
	return $flow['enabled'] || isset( $flow['scheduling_config']['studio']['held'] );
}

// Changes with any of the bot's automations, so a move can tell that it has them all as they are now.
function studio_get_automations_version( $id ) {
	return md5( wp_json_encode( array_map( static fn( $flow ) => array( $flow['flow_name'], $flow['sends'], $flow['source'], studio_get_schedule( $flow ), studio_is_on( $flow ) ), studio_get_bot_automations( $id ) ) ) );
}

// Everything the bot is and knows, without saved credentials. Its picture is a file only this home
// serves, so it's left out. Its automations go paused, with the chats of those to turn on once it
// lives there and of those to leave paused. Each is known there by its chat here.
function studio_export_bot( $id ) {
	$bundle = studio_run( 'datamachine/export-agent', array( 'agent' => studio_find_bot( $id )['agent_slug'], 'profile' => 'move', 'format' => 'inline' ) )['bundle'];
	unset( $bundle['agent']['agent_config']['icon_url'] );
	$automations = studio_get_bot_automations( $id );
	$chats       = static fn( $flows ) => array_values( array_map( static fn( $flow ) => $flow['sends']['session_id'], $flows ) );
	$moving      = $chats( $automations );
	$singles     = array_filter( $automations, 'studio_is_once' );
	// The export numbers what's in it from 1, so an automation is found by the chat it writes in.
	$flows = array();
	foreach ( $bundle['flows'] as $flow ) {
		$steps = array_filter( $flow['flow_config'], static fn( $step ) => 'message' === $step['step_type'] );
		$chat  = $steps ? reset( $steps )['flow_step_settings']['session_id'] ?? '' : '';
		if ( in_array( $chat, $moving, true ) ) {
			// Schedules keep following this computer's clock.
			$flow['scheduling_config'] = array( 'enabled' => false ) + $flow['scheduling_config'] + array( 'timezone' => wp_timezone_string() );
			$flows[ $flow['original_pipeline_id'] ] = array( 'chat' => $chat, 'flow' => $flow );
		}
	}
	$pipelines = array();
	foreach ( $bundle['pipelines'] as $pipeline ) {
		if ( isset( $flows[ $pipeline['original_id'] ] ) ) {
			$pipelines[] = array( 'portable_slug' => 'moved-from-studio-' . $flows[ $pipeline['original_id'] ]['chat'] ) + $pipeline;
		}
	}
	if ( count( $flows ) !== count( $moving ) || count( $pipelines ) !== count( $moving ) ) {
		throw new Exception( 'The export left out automations of ' . $id . '.' );
	}
	return array(
		'bundle'  => array( 'pipelines' => $pipelines, 'flows' => array_column( $flows, 'flow' ) ) + $bundle,
		'running' => $chats( array_filter( $automations, 'studio_is_on' ) ),
		'paused'  => $chats( array_filter( $automations, static fn( $flow ) => ! studio_is_on( $flow ) ) ),
		// A bundle doesn't carry when a single run is.
		'once'    => (object) array_combine( $chats( $singles ), array_map( static fn( $flow ) => (int) $flow['scheduling_config']['timestamp'], array_values( $singles ) ) ),
		'version' => studio_get_automations_version( $id ),
	);
}

function studio_assert_unchanged( $input ) {
	if ( studio_get_automations_version( $input['id'] ) !== $input['version'] ) {
		throw new Exception( 'The automations of ' . $input['id'] . ' changed while it moved.' );
	}
}

// Turns an automation on or off. One is held while its bot moves: it's off here because it may run on
// the site by now, and it's on again when the move fails.
function studio_turn_automation( $flow, $on, $held = false ) {
	$config = array( 'enabled' => $on ) + $flow['scheduling_config'];
	unset( $config['studio']['held'] );
	if ( $held ) {
		$config['studio']['held'] = true;
	}
	if ( $on ) {
		// Failures up to now no longer count.
		$config['studio']['resumed'] = (int) ( studio_get_runs( $flow['flow_id'] )[0]['job_id'] ?? 0 );
	}
	studio_run( 'datamachine/update-flow', array( 'flow_id' => $flow['flow_id'], 'scheduling_config' => $config ) );
}

function studio_hold_automations( $input ) {
	studio_assert_unchanged( $input );
	foreach ( studio_get_bot_automations( $input['id'] ) as $flow ) {
		if ( $flow['enabled'] ) {
			studio_turn_automation( $flow, false, true );
		}
	}
}

function studio_release_automations( $id ) {
	foreach ( studio_get_bot_automations( $id ) as $flow ) {
		if ( isset( $flow['scheduling_config']['studio']['held'] ) ) {
			studio_turn_automation( $flow, true );
		}
	}
}

function studio_leave_out_bot( $input ) {
	studio_find_bot( $input['id'] );
	// Any that was turned on again by hand.
	studio_hold_automations( $input );
	update_option( 'studio_moved_bots', get_option( 'studio_moved_bots', array() ) + array( $input['id'] => time() ) );
	return studio_list_bots();
}

function studio_chat_policies( $bots, $site, $site_bots ) {
	$sites = get_option( 'studio_bot_sites', array() );
	$policies = array( 'studio' => array() );
	foreach ( $bots as $bot ) {
		$id = $bot['agent_slug'];
		$policies[ $id ] = isset( $sites[ $id ] ) && ! in_array( $site, $sites[ $id ], true ) ? null : array();
	}
	foreach ( $site_bots as $bot ) {
		$policies[ $bot['id'] ] = $bot['policy'] + array( 'respond' => 'mention' );
	}
	return $policies;
}

function studio_sync_chat( $chat, $policies, $overrides ) {
	$scope = array( 'type' => 'session', 'id' => $chat );
	$known = array_column( studio_run( 'agents/list-members', array( 'scope' => $scope ) )['members'], 'overrides', 'member' );
	foreach ( $known as $member => $policy ) {
		if ( str_starts_with( $member, 'agent:' ) && ! array_key_exists( substr( $member, 6 ), $policies ) ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member, 'operation' => 'remove' ) );
		}
	}
	foreach ( $policies as $id => $base ) {
		$member = 'agent:' . $id;
		$policy = null === $base ? array( 'respond' => 'never' ) : ( $overrides[ $id ] ?? array() ) + $base;
		if ( $policy != ( $known[ $member ] ?? array() ) ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member ) + ( $policy ? array( 'operation' => 'set', 'policy' => $policy ) : array( 'operation' => 'remove' ) ) );
		}
	}
}

function studio_home_chat( $input, $channel = '' ) {
	$key = empty( $input['session'] ) ? '' : 'studio_chat_' . $input['session'];
	$chat = ( $input['chat'] ?? '' ) ?: ( $key ? get_option( $key, '' ) : '' );
	if ( '' === $chat && '' !== $channel ) {
		$chat = studio_run( 'agents/create-conversation-session', array( 'agent' => 'studio', 'session_owner' => array( 'type' => 'channel', 'key' => $channel ) ) )['session']['session_id'];
	}
	$origin = $input['origin'] ?? null;
	if ( '' !== $chat && '' !== $channel && 'person' === ( $origin['author']['type'] ?? '' ) && ! empty( $input['originMentions'] ) ) {
		studio_run( 'agents/append-conversation-session', array( 'session_id' => $chat, 'session_owner' => array( 'type' => 'channel', 'key' => $channel ), 'messages' => array( array(
			'id' => $origin['entryId'], 'role' => 'user', 'content' => $origin['text'],
			'metadata' => array( 'mentions' => $input['originMentions'] ),
		) ) ) );
	}
	if ( $key && '' !== $channel ) {
		update_option( $key, $chat, false );
	}
	return $chat;
}

function studio_channel_policy_key( $input ) {
	if ( ! empty( $input['channelId'] ) ) {
		return 'studio_channel_policy_' . $input['channelId'];
	}
	if ( ! empty( $input['general'] ) ) {
		return 'studio_channel_policy_general' . ( isset( $input['generalSite'] ) ? '_site_' . $input['generalSite'] : '' );
	}
	return '';
}

function studio_channel_overrides( $input, $key, $main_chat = '' ) {
	// A main chat may still hold the settings from before its channel had its own.
	$saved = get_option( $key, null );
	if ( null !== $saved ) {
		return $saved;
	}
	$main_chat = $main_chat ?: studio_home_chat( array( 'session' => $input['mainSession'] ?? '' ) );
	return $main_chat ? get_option( 'studio_chat_policy_' . $main_chat, array() ) : array();
}

function studio_apply_channel_overrides( $overrides, $inherited ) {
	foreach ( $inherited as $id => $policy ) {
		$overrides[ $id ] = ( $overrides[ $id ] ?? array() ) + $policy;
	}
	return $overrides;
}

function studio_chat_members( $input ) {
	$bots = studio_get_bots();
	$policies = studio_chat_policies( $bots, $input['site'] ?? '', $input['siteBots'] );
	$local_channel = $input['channelId'] ?? '';
	$general = ! empty( $input['general'] );
	$channel = $local_channel ?: (string) get_option( 'studio_channel', '' );
	if ( isset( $input['changes'] ) ) {
		foreach ( array_keys( $input['changes'] ) as $id ) {
			if ( ! isset( $policies[ $id ] ) ) {
				throw new Exception( __( 'That bot is no longer in this chat.' ) );
			}
		}
	}
	$channel_key = studio_channel_policy_key( $input );
	$channel_scope = $channel_key && ! empty( $input['channelScope'] );
	$defaults = array();
	if ( $channel || isset( $input['changes'] ) ) {
		$synced = studio_sync_channel( $bots, $local_channel );
		$channel = $synced['id'];
		// Use sparse defaults for General, so a change to "respond" can also change the implicit start mode.
		$defaults = $general ? $synced['overrides'] : $synced['policies'];
	}
	$chat = studio_home_chat( $input, isset( $input['changes'] ) && ! $channel_scope ? $channel : '' );
	$key = $channel_scope ? $channel_key : 'studio_chat_policy_' . $chat;
	$overrides = $channel_scope
		? studio_channel_overrides( $input, $key, $chat )
		: ( $chat ? get_option( $key, array() ) : array() );
	if ( isset( $input['changes'] ) ) {
		foreach ( $input['changes'] as $id => $policy ) {
			if ( null === $policy ) {
				unset( $overrides[ $id ] );
			} else {
				$overrides[ $id ] = $policy;
			}
		}
		update_option( $key, $overrides, false );
		if ( $channel_scope && $chat ) {
			delete_option( 'studio_chat_policy_' . $chat );
		}
	}
	$inherited = $channel_key && ! $channel_scope ? studio_channel_overrides( $input, $channel_key ) : array();
	$effective = studio_apply_channel_overrides( $overrides, $inherited );
	$explicit = get_option( 'studio_explicit_bot_defaults', array() );
	$defaults_at_home = AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Conversation_Member_Store::site_policy();
	$members = array();
	foreach ( $policies as $id => $base ) {
		if ( null === $base ) {
			continue;
		}
		$local = $overrides[ $id ] ?? array();
		$member = 'agent:' . $id;
		$starter = 'studio' === $id ? array( 'respond' => 'always' ) : array();
		$override = $effective[ $id ] ?? array();
		if ( 'studio' === $id && $channel_key && empty( $explicit[ $id ] ) && ( ! $general || ! isset( $override['respond'] ) ) ) {
			// Only Studio's Members list knows this one: see $studio_fallback.
			$base += array( 'respond' => 'fallback', 'continue' => 'addressed' );
		}
		if ( $general && in_array( $override['respond'] ?? '', array( 'mention', 'fallback' ), true ) ) {
			$override += array( 'continue' => 'addressed' );
		}
		$policy = $override + $base + ( $defaults[ $member ] ?? array() ) + $starter + $defaults_at_home;
		$sources = array_fill_keys( array_keys( $local ), $channel_scope ? 'channel' : 'session' )
			+ array_fill_keys( array_keys( $inherited[ $id ] ?? array() ), 'channel' );
		$members[ $id ] = array( 'policy' => (object) $policy, 'overrides' => (object) $local, 'policySource' => (object) $sources );
	}
	return (object) $members;
}

// A bot's automations: Data Machine flows that message it, each in a pipeline of its own. The flow
// keeps what Studio adds, which is the chat it writes in and its schedule in words.
function studio_get_automations() {
	$moved = get_option( 'studio_moved_bots', array() );
	$found = array();
	foreach ( studio_run( 'datamachine/get-flows', array( 'per_page' => 0 ) )['flows'] as $flow ) {
		$steps = array_filter( $flow['flow_config'], static fn( $step ) => 'message' === $step['step_type'] );
		$reads = current( array_filter( $flow['flow_config'], static fn( $step ) => 'fetch' === $step['step_type'] ) );
		if ( isset( $flow['scheduling_config']['studio'] ) && $steps ) {
			$sends = reset( $steps )['handler_config'];
			if ( ! isset( $moved[ $sends['agent'] ] ) ) {
				$found[ $flow['flow_id'] ] = array( 'step' => (string) array_key_first( $steps ), 'sends' => $sends, 'source' => $reads ? array( 'type' => $reads['handler_slugs'][0], 'settings' => array_diff_key( $reads['handler_configs'][ $reads['handler_slugs'][0] ], array( 'max_items' => 0 ) ) ) : null ) + $flow;
			}
		}
	}
	return $found;
}

function studio_get_automation( $id ) {
	return studio_get_automations()[ $id ] ?? throw new Exception( 'There is no automation ' . $id . '.' );
}

function studio_is_once( $flow ) {
	return 'one_time' === ( $flow['scheduling_config']['interval'] ?? '' );
}

// The time of a single run on the person's clock, or nothing when the schedule isn't one.
function studio_read_once( $schedule ) {
	$date = DateTimeImmutable::createFromFormat( '!Y-m-d H:i', $schedule, wp_timezone() );
	// PHP moves a day that doesn't exist to the next one.
	return $date && $date->format( 'Y-m-d H:i' ) === $schedule ? $date->getTimestamp() : null;
}

// As it was asked for: a cron expression, or the time of a single run.
function studio_get_schedule( $flow ) {
	$config = $flow['scheduling_config'];
	return studio_is_once( $flow ) ? wp_date( 'Y-m-d H:i', $config['timestamp'] ) : $config['cron_expression'];
}

function studio_list_automations() {
	$time = static fn( $date ) => $date ? strtotime( $date . ' UTC' ) : null;
	return array_values( array_map( static fn( $flow ) => array(
		'id'       => (string) $flow['flow_id'],
		'name'     => $flow['flow_name'],
		'bot'      => $flow['sends']['agent'],
		'chat'     => $flow['scheduling_config']['studio']['chat'],
		'message'  => $flow['sends']['message'],
		'source'   => $flow['source'] ? array( 'settings' => (object) $flow['source']['settings'] ) + $flow['source'] : null,
		'reads'    => $flow['scheduling_config']['studio']['reads'] ?? null,
		'schedule' => studio_get_schedule( $flow ),
		'when'     => $flow['scheduling_config']['studio']['when'],
		'paused'   => ! $flow['enabled'],
		'next'     => $time( $flow['next_run'] ),
		'last'     => $time( $flow['last_run'] ),
	), studio_get_automations() ) );
}

// What an automation can read first: all that Data Machine fetches from elsewhere, once it's connected.
// What needs nothing from the person reads this WordPress itself, or files uploaded to it.
function studio_list_sources() {
	$found = array();
	foreach ( studio_run( 'datamachine/get-handlers', array( 'step_type' => 'fetch' ) )['handlers'] as $type => $handler ) {
		$fields = (array) studio_run( 'datamachine/get-handler-config-fields', array( 'handler_slug' => $type ) )['fields'];
		$needs  = array_filter( $fields, static fn( $field ) => ! empty( $field['required'] ) );
		$stuck  = array_filter( $needs, static fn( $field ) => 'select' === $field['type'] && empty( $field['options'] ) );
		if ( $stuck || ( $handler['requires_auth'] ? empty( $handler['is_authenticated'] ) : ! $needs ) ) {
			continue;
		}
		unset( $fields['max_items'] );
		$found[ $type ] = array(
			'type'        => $type,
			'name'        => $handler['label'],
			'description' => $handler['description'],
			'settings'    => (object) array_map( static fn( $field ) => array(
				'name'        => $field['label'],
				'description' => $field['description'] ?? '',
				'required'    => ! empty( $field['required'] ),
			) + ( 'select' === $field['type'] ? array( 'options' => (object) $field['options'] ) : array() ), $fields ),
		);
	}
	return $found;
}

// What a source reads, in the person's words: its address, and what else it's set to.
function studio_describe_source( $source ) {
	$known = studio_list_sources()[ $source['type'] ] ?? throw new Exception( 'There is nothing to read called ' . $source['type'] . '.' );
	$reads = array();
	$rest  = array();
	foreach ( (array) $known['settings'] as $id => $field ) {
		$value = $source['settings'][ $id ] ?? '';
		if ( $field['required'] ) {
			$reads[] = '' === $value ? throw new Exception( $known['name'] . ' needs ' . $id . '.' ) : $value;
		} elseif ( '' !== $value ) {
			$rest[] = $field['name'] . ': ' . ( ( (array) ( $field['options'] ?? array() ) )[ $value ] ?? ( is_bool( $value ) ? wp_json_encode( $value ) : $value ) );
		}
	}
	$unknown = array_diff_key( $source['settings'], (array) $known['settings'] );
	if ( $unknown ) {
		throw new Exception( $known['name'] . ' has no setting ' . implode( ', ', array_keys( $unknown ) ) . '.' );
	}
	return array( 'reads' => implode( ', ', $reads ) ?: $known['name'], 'details' => $rest );
}

// The items there now, which aren't new to an automation added after them, and what Data Machine files
// them under.
function studio_read_source( $source ) {
	$items = array_column( studio_run( 'datamachine/test-handler', array(
		'handler_slug' => $source['type'],
		'config'       => array( 'max_items' => 0 ) + $source['settings'],
		'limit'        => 0,
	) )['packets'], 'metadata' );
	return array( 'type' => $items[0]['handler'] ?? '', 'ids' => array_map( 'strval', array_column( $items, 'item_identifier' ) ) );
}

// What was there before the automation reads it in another way. What it hasn't sent yet, it still will.
function studio_read_seen( $source, $reads, $flow ) {
	$now = studio_read_source( $source );
	if ( ! $flow || ! $flow['source'] || $source['type'] !== $flow['source']['type'] || $reads !== ( $flow['scheduling_config']['studio']['reads'] ?? null ) ) {
		return $now;
	}
	$before = studio_read_source( $flow['source'] );
	if ( $before['ids'] ) {
		$unsent = studio_run( 'datamachine/processed-items-find-never-processed', array(
			'flow_step_id'          => (string) array_key_first( $flow['flow_config'] ),
			'source_type'           => $before['type'],
			'candidate_identifiers' => $before['ids'],
			'limit'                 => count( $before['ids'] ),
		) )['never_processed'];
		$now['ids'] = array_values( array_diff( $now['ids'], $unsent ) );
	}
	return $now;
}

function studio_save_automation( $input ) {
	$once     = studio_read_once( $input['schedule'] );
	$schedule = $once ? array( 'interval' => 'one_time', 'timestamp' => $once ) : array( 'interval' => 'cron', 'cron_expression' => $input['schedule'] );
	$source   = $input['source'] ?? null;
	$reads    = $source ? studio_describe_source( $source )['reads'] : null;
	$flow     = isset( $input['id'] ) ? studio_get_automation( $input['id'] ) : null;
	if ( $flow && $source == $flow['source'] ) {
		$old  = array_diff_key( $flow['scheduling_config'], array( 'cron_expression' => 1, 'timestamp' => 1 ) );
		studio_run( 'datamachine/update-flow-step', array( 'flow_step_id' => $flow['step'], 'flow_step_settings' => array( 'message' => $input['message'] ) + $flow['sends'] ) );
		studio_run( 'datamachine/update-flow', array(
			'flow_id'           => $flow['flow_id'],
			'flow_name'         => wp_slash( $input['name'] ),
			'scheduling_config' => $schedule + array( 'studio' => array( 'when' => $input['when'] ) + $old['studio'] ) + $old,
		) );
		return;
	}
	// One that reads something else has other steps, so it's added again.
	if ( $flow ) {
		$input += array( 'bot' => $flow['sends']['agent'], 'chat' => $flow['scheduling_config']['studio']['chat'] );
	}
	$seen  = $source ? studio_read_seen( $source, $reads, $flow ) : null;
	$added = studio_run( 'datamachine/create-pipeline', array(
		'pipeline_name' => wp_slash( $input['name'] ),
		// The home has no agent for a site's bot, so the step names it.
		'agent_id'      => (int) ( studio_get_agents()[ $input['bot'] ]['agent_id'] ?? 0 ),
		'workflow'      => array( 'steps' => array_merge(
			$source ? array( array(
				'step_type'       => 'fetch',
				'handler_slugs'   => array( $source['type'] ),
				'handler_configs' => array( $source['type'] => array( 'max_items' => 20 ) + $source['settings'] ),
			) ) : array(),
			array( array(
				'step_type'          => 'message',
				'flow_step_settings' => array(
					'message'    => $input['message'],
					'agent'      => $input['bot'],
					'session_id' => studio_home_chat( array(), studio_sync_channel( studio_get_bots() )['id'] ),
				),
			) )
		) ),
		'flow_config'   => array(
			'flow_name'         => wp_slash( $input['name'] ),
			// Off until it's known what it has seen, and the one it replaces is gone.
			'scheduling_config' => $schedule + array( 'enabled' => false, 'studio' => array( 'chat' => $input['chat'], 'when' => $input['when'], 'reads' => $reads ) + array_intersect_key( $flow['scheduling_config']['studio'] ?? array(), array( 'held' => 1 ) ) ),
		),
	) );
	try {
		$new = studio_get_automation( $added['flow_id'] );
		if ( $seen && $seen['ids'] ) {
			studio_run( 'datamachine/mark-items-processed', array(
				'flow_step_id'     => (string) array_key_first( $new['flow_config'] ),
				'source_type'      => $seen['type'],
				'item_identifiers' => $seen['ids'],
			) );
		}
		if ( $flow ) {
			studio_delete_automation( $flow['flow_id'] );
		}
	} catch ( Throwable $error ) {
		studio_run( 'datamachine/delete-pipeline', array( 'pipeline_id' => $added['pipeline_id'] ) );
		throw $error;
	}
	if ( ! $flow || $flow['enabled'] ) {
		studio_turn_automation( $new, true );
	}
}

function studio_delete_automation( $id ) {
	studio_run( 'datamachine/delete-pipeline', array( 'pipeline_id' => studio_get_automation( $id )['pipeline_id'] ) );
}

// Lists the automations after a change, says what they can read, or tries a new one out.
function studio_change_automations( $input ) {
	studio_get_agents();
	if ( isset( $input['sources'] ) ) {
		return array_values( studio_list_sources() );
	}
	if ( isset( $input['preview'] ) ) {
		$source = $input['source'] ?? null;
		$about  = $source ? studio_describe_source( $source ) : array();
		if ( $source ) {
			studio_read_source( $source );
		}
		$once  = studio_read_once( $input['preview'] );
		$next  = static fn( $after ) => $once ? ( $once > $after ? $once : null ) : DataMachine\\Engine\\Scheduling\\FlowRoutines::next_cron_run( $input['preview'], $after );
		$first = $next( time() );
		return array( 'next' => $first ? array_values( array_filter( array( $first, $next( $first ) ) ) ) : array() ) + $about;
	}
	if ( isset( $input['delete'] ) ) {
		studio_delete_automation( $input['delete'] );
	}
	if ( isset( $input['save'] ) ) {
		studio_save_automation( $input['save'] );
	}
	if ( isset( $input['pause'] ) ) {
		studio_turn_automation( studio_get_automation( $input['pause']['id'] ), ! $input['pause']['paused'] );
	}
	if ( isset( $input['hold'] ) ) {
		studio_hold_automations( $input['hold'] );
	}
	if ( isset( $input['release'] ) ) {
		studio_release_automations( $input['release'] );
	}
	return studio_list_automations();
}

// The latest runs of an automation, newest first.
function studio_get_runs( $id ) {
	return studio_run( 'datamachine/get-jobs', array( 'flow_id' => (int) $id, 'per_page' => 3 ) )['jobs'];
}

// Runs the steps that are ready, up to the next reply it waits for. Resolves with how that went.
function studio_continue_run( $id ) {
	$run = studio_get_runs( $id )[0] ?? null;
	if ( $run ) {
		// A run that waits is an error to it.
		wp_get_ability( 'datamachine/drain-job' )->execute( array( 'job_id' => (int) $run['job_id'] ) );
	}
	return studio_get_runs( $id )[0]['status'] ?? '';
}

// Runs an automation that's due, and Action Scheduler sets the next time. Resolves with whether it
// ran: it's due only once, and its earlier steps can end it when they find nothing to send.
function studio_run_automation( $flow ) {
	if ( ! $flow['next_run'] || strtotime( $flow['next_run'] . ' UTC' ) > time() ) {
		return false;
	}
	$id = $flow['flow_id'];
	if ( studio_is_once( $flow ) ) {
		$pending = as_get_scheduled_actions( array( 'hook' => 'datamachine_run_flow_once', 'args' => array( 'flow_id' => (int) $id ), 'status' => 'pending' ), 'ids' );
	} else {
		$pending = AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::backend()->pending_by_routine()[ 'flow-' . $id ];
	}
	ActionScheduler::runner()->process_action( reset( $pending ), 'WordPress Studio' );
	return ! str_starts_with( studio_continue_run( $id ), 'completed' );
}

// A single run is over once it has run, so it goes. One that failed stays, turned off: turning it on
// tries it again. Data Machine has forgotten its schedule by then, so it's as it was before the run.
// Resolves with whether it failed.
function studio_finish_once( $flow ) {
	$status = studio_is_once( $flow ) ? studio_get_runs( $flow['flow_id'] )[0]['status'] ?? '' : '';
	if ( str_starts_with( $status, 'completed' ) ) {
		studio_run( 'datamachine/delete-pipeline', array( 'pipeline_id' => $flow['pipeline_id'] ) );
	} elseif ( preg_match( '/^(failed|cancelled)/', $status ) ) {
		studio_turn_automation( $flow, false );
		return true;
	}
	return false;
}

// Pauses an automation once it has failed three times in a row. Resolves with whether it did.
function studio_pause_failing( $flow ) {
	$since  = $flow['scheduling_config']['studio']['resumed'] ?? 0;
	$failed = array_filter( studio_get_runs( $flow['flow_id'] ), static fn( $run ) => $run['job_id'] > $since && str_starts_with( $run['status'], 'failed' ) );
	if ( ! $flow['enabled'] || count( $failed ) < 3 ) {
		return false;
	}
	studio_run( 'datamachine/pause-flow', array( 'flow_id' => $flow['flow_id'] ) );
	return true;
}

// Ends the turn that ran, sends the message if there is one, and answers with the next turn. The
// home decides who takes it, from the chat's members, their response policies and the mentions;
// Studio runs it, so the home only hands it over.
function studio_take_turn( $input ) {
	$bots  = studio_get_bots();
	$turns = array();
	// Not there once it's deleted. Read before its turn ends, when Data Machine forgets a single run.
	$automation = isset( $input['automation'] ) ? studio_get_automations()[ $input['automation'] ] ?? null : null;
	// A site's bots live there, so the home knows them for this request alone. By now Data Machine has
	// stored the agents registered as usual, which would make these the home's own.
	foreach ( $input['siteBots'] ?? array() as $bot ) {
		WP_Agents_Registry::get_instance()->register( $bot['id'], array( 'label' => $bot['name'] ) );
	}
	add_filter( 'wp_agent_chat_handler', static function () use ( &$turns ) {
		return static function ( $turn ) use ( &$turns ) {
			$turns[] = array( 'agent' => $turn['agent'], 'runId' => $turn['run_id'], 'claimToken' => $turn['_agents_run_claim_token'], 'judge' => ! empty( $turn['judge'] ), 'rule' => $turn['judge_criteria'] ?? '', 'message' => $turn['message'] ?? '' );
			return array( 'session_id' => $turn['session_id'], 'reply' => '', 'status' => 'pending', 'completed' => false );
		};
	}, 1000 );
	$mentions = static fn( $ids ) => array_map( static fn( $id ) => array( 'type' => 'agent', 'id' => $id ), $ids );

	$chat = $input['chat'] ?? '';
	$cancel = static function () use ( &$turns ) {
		while ( $turns ) {
			$turn = array_shift( $turns );
			wp_get_ability( 'agents/set-chat-run-status' )->execute( array( 'run_id' => $turn['runId'], 'claim_token' => $turn['claimToken'], 'status' => 'cancelled' ) );
		}
	};
	$ended = $input['ended'] ?? null;
	if ( $ended ) {
		$claim = static fn( $turn ) => array( 'run_id' => $turn['runId'], 'claim_token' => $turn['claimToken'] );
		if ( ! empty( $ended['reply'] ) ) {
			studio_run( 'agents/append-chat-run-messages', $claim( $ended['turn'] ) + array(
				'messages' => array( array( 'role' => 'assistant', 'content' => $ended['reply'], 'metadata' => array( 'mentions' => $mentions( $ended['mentions'] ) ) ) ),
			) );
		}
		$status = $claim( $ended['turn'] ) + array( 'status' => $ended['status'] );
		if ( 'completed' === $ended['status'] ) {
			studio_run( 'agents/set-chat-run-status', $status );
		} else {
			// Its lease may have ended it already, when Studio quit during the turn.
			wp_get_ability( 'agents/set-chat-run-status' )->execute( $status );
		}
		$turns = array_merge( get_option( 'studio_started_turns_' . $chat, array() ), $turns );
		if ( 'completed' !== $ended['status'] ) {
			// Whatever stopped this turn stops those waiting behind it.
			$cancel();
			delete_option( 'studio_started_turns_' . $chat );
		}
	}

	$due        = false;
	$ran        = $automation && ( $ended || ( $automation['next_run'] && strtotime( $automation['next_run'] . ' UTC' ) <= time() ) );
	if ( $automation && $ended ) {
		studio_continue_run( $automation['flow_id'] );
	}
	if ( isset( $input['message'] ) || ( $automation && ! $ended ) ) {
		$synced = studio_sync_channel( $bots, $input['channelId'] ?? '' );
		$channel = $synced['id'];
		// An automation has a chat of its own here, where bots follow what's set in the one it writes in.
		$chat = $automation ? $automation['sends']['session_id'] : studio_home_chat( $input, $channel );
		$set_in = $automation ? studio_home_chat( array( 'session' => $automation['scheduling_config']['studio']['chat'] ) ) : $chat;
		$policies = studio_chat_policies( $bots, $input['site'] ?? '', $input['siteBots'] ?? array() );
		$overrides = get_option( 'studio_chat_policy_' . $set_in, array() );
		$channel_key = studio_channel_policy_key( $input );
		if ( ! empty( $input['general'] ) ) {
			$main = ! empty( $input['mainSession'] ) &&
				$input['mainSession'] === ( $input['session'] ?? $automation['scheduling_config']['studio']['chat'] ?? '' );
			$inherited = studio_channel_overrides( $input, $channel_key, $main ? $set_in : '' );
			$overrides = studio_apply_channel_overrides( $main ? array() : $overrides, $inherited );
		}
		foreach ( $overrides as &$policy ) {
			if ( 'mention' === ( $policy['respond'] ?? '' ) && ! isset( $policy['continue'] ) ) {
				$policy['continue'] = 'addressed';
			}
		}
		unset( $policy );
		if ( ! empty( $input['channelId'] ) ) {
			$overrides = studio_apply_channel_overrides( $overrides, get_option( $channel_key, array() ) );
		}
		$explicit = get_option( 'studio_explicit_bot_defaults', array() );
		$studio_fallback = empty( $explicit['studio'] ) && ( $channel_key ? ! isset( $overrides['studio']['respond'] ) : empty( $overrides['studio'] ) );
		if ( ! empty( $input['general'] ) ) {
			if ( 'fallback' === ( $overrides['studio']['respond'] ?? '' ) ) {
				$studio_fallback = true;
			}
			if ( $studio_fallback ) {
				$overrides['studio']['respond'] = 'mention';
				$policies['studio'] = array( 'continue' => 'addressed' );
			}
			// Use the same sparse everywhere policies as Members, before the router fills defaults.
			foreach ( $policies as $id => &$base ) {
				if ( null !== $base ) {
					$base += $synced['overrides'][ 'agent:' . $id ] ?? array();
				}
			}
			unset( $base );
		}
		if ( ! empty( $input['channelId'] ) ) {
			if ( ! empty( $explicit['studio'] ) ) {
				$policies['studio'] = studio_sync_channel( $bots )['policies']['agent:studio'] ?? array();
			} elseif ( $studio_fallback ) {
				$policies['studio'] = array( 'respond' => 'mention', 'continue' => 'addressed' );
			}
			// A message to a person must not fall back to WordPress Studio.
			foreach ( $input['mentions'] ?? array() as $mention ) {
				if ( 'user' === $mention['type'] ) {
					$studio_fallback = false;
					break;
				}
			}
		}
		studio_sync_chat( $chat, $policies, $overrides );
		if ( $automation ) {
			$due = studio_run_automation( $automation );
		} else {
			// Left from before Studio quit. A bot that still has a turn would keep this message waiting.
			$turns = get_option( 'studio_started_turns_' . $chat, array() );
			$cancel();
			studio_run( 'agents/chat', array(
				'agent'      => 'studio',
				'session_id' => $chat,
				'message'    => $input['message'],
				'mentions'   => $input['mentions'],
			) + array_intersect_key( $input, array( 'client_context' => true ) ) );
		}
	}
	// Bots mentioned together start at once, but only one answers at a time here.
	$turn = array_shift( $turns );
	if ( $turns ) {
		update_option( 'studio_started_turns_' . $chat, $turns, false );
	} else {
		delete_option( 'studio_started_turns_' . $chat );
	}
	return array( 'chat' => $chat, 'turn' => $turn, 'studioFallback' => $studio_fallback ?? true ) + ( isset( $input['automation'] ) ? array(
		'due'         => $due,
		// It failed before its message to the bot.
		'unread'      => $due && ! $turn && $automation['source'] && empty( datamachine_get_engine_data( (int) studio_get_runs( $automation['flow_id'] )[0]['job_id'] )['message_run'] ),
		'paused'      => $ran && ( studio_is_once( $automation ) ? studio_finish_once( $automation ) : ( $due || $ended ) && studio_pause_failing( $automation ) ),
		'automations' => studio_list_automations(),
	) : array() );
}
`;
