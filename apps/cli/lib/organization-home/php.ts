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
	$policies = array_column( studio_run( 'agents/list-members', array( 'scope' => $scope ) )['members'], 'policy', 'member' );
	$known    = array_map( static fn( $bot ) => 'agent:' . $bot['agent_slug'], $bots );
	foreach ( array_diff( array_keys( $policies ), $known, array( 'agent:studio' ) ) as $gone ) {
		if ( str_starts_with( $gone, 'agent:' ) ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $gone, 'operation' => 'remove' ) );
		}
	}
	// Local channels inherit the organization's bot defaults; threads hold their own overrides.
	foreach ( $known as $member ) {
		$policy = $defaults[ $member ] ?? array( 'respond' => 'mention' );
		if ( ! isset( $policies[ $member ] ) || ( $local_channel && $policy != $policies[ $member ] ) ) {
			$policies[ $member ] = $policy;
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member, 'operation' => 'set', 'policy' => $policy ) );
		}
	}
	return array( 'id' => $channel, 'policies' => $policies );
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
	return '' === $rule ? array( 'answers' => $policy['respond'] ) : array( 'answers' => 'rule', 'rule' => $rule );
}

function studio_list_files( $agent_id ) {
	return studio_run( 'datamachine/list-injectable-memory-files', array( 'agent_id' => $agent_id, 'user_id' => get_current_user_id() ) );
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
			'files' => $files['files'] ?? array(),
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
	$listed[] = array( 'id' => 'studio', 'name' => 'WordPress Studio', 'files' => studio_list_files( $studio['agent_id'] )['files'] ?? array() )
		+ studio_read_bot_model( studio_read_config( $studio['agent_id'] ) )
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
	if ( ! empty( $input['answers'] ) ) {
		studio_run( 'agents/update-member', array(
			'scope'     => array( 'type' => 'channel', 'id' => studio_sync_channel( studio_get_bots() )['id'] ),
			'member'    => 'agent:' . $input['id'],
			'operation' => 'set',
			// With criteria, the agent judges each message by them.
			'policy'    => 'rule' === $input['answers'] ? array( 'respond' => 'always', 'criteria' => $input['rule'] ) : array( 'respond' => $input['answers'] ),
		) );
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
	studio_run( 'datamachine/update-agent-memory', array( 'agent_id' => $bot['agent_id'] ) + array_intersect_key( $input, array_flip( array( 'file', 'section', 'content', 'mode' ) ) ) );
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
	if ( ! isset( $input['content'] ) && empty( $input['delete'] ) ) {
		return studio_use_knowledge( $input );
	}
	$lock = fopen( dirname( ABSPATH ) . '/documents-write.lock', 'c' );
	if ( ! $lock ) {
		throw new Exception( 'Could not lock shared documents.' );
	}
	try {
		if ( ! flock( $lock, LOCK_EX ) ) {
			throw new Exception( 'Could not lock shared documents.' );
		}
		return studio_use_knowledge( $input );
	} finally {
		fclose( $lock );
	}
}

// WordPress's modified date only has second precision.
function studio_document_version( $article ) {
	return hash( 'sha256', wp_json_encode( array( $article['modified'], $article['title'], $article['content'], $article['last_editor'] ?? null ) ) );
}

function studio_use_knowledge( $input ) {
	$by_bot = isset( $input['id'] );
	if ( $by_bot ) {
		studio_get_agents();
		// A document names the bot that changed it. One that lives on a site isn't an agent here, and
		// Data Machine names Studio's own after this WordPress.
		$agents = WP_Agents_Registry::get_instance();
		if ( $agents->is_registered( $input['id'] ) ) {
			$agents->unregister( $input['id'] );
		}
		$agents->register( $input['id'], array( 'label' => $input['name'] ) );
		add_filter( 'agents_api_execution_principal', static fn() => AgentsAPI\\AI\\WP_Agent_Execution_Principal::user_session( get_current_user_id(), $input['id'] ) );
	} else {
		studio_set_home_user();
	}
	// Intelligence 2.0.1 saves the text as it is, and WordPress then removes its backslashes.
	add_filter( 'wp_insert_post_data', static fn( $post ) => 'wiki' === $post['post_type'] ? array( 'post_content' => wp_slash( $post['post_content'] ) ) + $post : $post );
	$document = (string) ( $input['document'] ?? '' );
	$all      = static fn() => array_map( static fn( $post ) => array( 'id' => $post->ID, 'title' => $post->post_title ), get_posts( array( 'post_type' => 'wiki', 'numberposts' => $by_bot ? 200 : -1, 'orderby' => 'title', 'order' => 'ASC' ) ) );

	// A deleted document stays in the trash, where Intelligence still finds it by its number.
	if ( '' !== $document && 'publish' !== get_post_status( (int) $document ) ) {
		if ( ! $by_bot ) {
			return array( 'refused' => 'gone' );
		}
		throw new Exception( 'There is no document ' . $document . '.' );
	}
	if ( ! $by_bot && ! empty( $input['delete'] ) ) {
		studio_run_wiki( 'delete', array( 'slug' => $document ) );
		return array( 'success' => true );
	}
	if ( ! isset( $input['content'] ) ) {
		if ( '' !== $document ) {
			$article = studio_run_wiki( 'read', array( 'slug' => $document ) )['article'];
			$editor  = $article['last_editor'] ?? array();
			return array( 'title' => $article['title'], 'content' => $article['content'], 'changed' => $by_bot ? $article['modified'] : studio_document_version( $article ), 'changedBy' => $editor['bot']['label'] ?? ( $by_bot ? 'the user' : null ) ) + ( $by_bot ? array() : array( 'modified' => $article['modified'] ) );
		}
		$query = trim( $input['query'] ?? '' );
		$found = '' === $query ? array() : studio_run_wiki( 'search', array( 'query' => $query, 'limit' => 20 ) )['results'];
		return array( 'documents' => $found ? array_map( static fn( $item ) => array( 'id' => $item['id'], 'title' => $item['title'], 'excerpt' => $item['snippet'] ?? '' ), $found ) : $all() );
	}
	if ( '' === $document ) {
		$title = trim( $input['title'] ?? '' );
		if ( '' === $title ) {
			throw new Exception( 'A new document needs a title.' );
		}
		foreach ( $all() as $known ) {
			if ( 0 === strcasecmp( $known['title'], $title ) ) {
				if ( ! $by_bot ) {
					return array( 'refused' => 'taken' );
				}
				throw new Exception( 'Document ' . $known['id'] . ' already has that title. Change it instead.' );
			}
		}
		$saved = studio_run_wiki( 'create', array( 'title' => $title, 'content' => $input['content'] ) );
	} elseif ( ! $by_bot ) {
		$article = studio_run_wiki( 'read', array( 'slug' => $document ) )['article'];
		if ( studio_document_version( $article ) !== ( $input['changed'] ?? null ) ) {
			return array( 'refused' => 'changed' );
		}
		$saved = studio_run_wiki( 'update', array( 'slug' => $document, 'content' => $input['content'] ) );
	} elseif ( isset( $input['find'] ) ) {
		$saved = studio_run_wiki( 'patch', array( 'slug' => $document, 'find' => $input['find'], 'replace' => $input['content'] ) );
	} else {
		$saved = studio_run_wiki( 'update', array( 'slug' => $document ) + array_intersect_key( $input, array( 'title' => 1, 'content' => 1 ) ) );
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
	return md5( wp_json_encode( array_map( static fn( $flow ) => array( $flow['flow_name'], $flow['sends'], $flow['source'], $flow['scheduling_config']['cron_expression'], studio_is_on( $flow ) ), studio_get_bot_automations( $id ) ) ) );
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
	if ( $key && '' !== $channel ) {
		update_option( $key, $chat, false );
	}
	return $chat;
}

function studio_chat_members( $input ) {
	$bots = studio_get_bots();
	$policies = studio_chat_policies( $bots, $input['site'] ?? '', $input['siteBots'] );
	$local_channel = $input['channelId'] ?? '';
	$channel = $local_channel ?: (string) get_option( 'studio_channel', '' );
	if ( isset( $input['changes'] ) ) {
		foreach ( array_keys( $input['changes'] ) as $id ) {
			if ( ! isset( $policies[ $id ] ) ) {
				throw new Exception( __( 'That bot is no longer in this chat.' ) );
			}
		}
	}
	if ( $local_channel || isset( $input['changes'] ) ) {
		$channel = studio_sync_channel( $bots, $local_channel )['id'];
	}
	$chat = studio_home_chat( $input, isset( $input['changes'] ) ? $channel : '' );
	$key = 'studio_chat_policy_' . $chat;
	$overrides = $chat ? get_option( $key, array() ) : array();
	if ( isset( $input['changes'] ) ) {
		foreach ( $input['changes'] as $id => $policy ) {
			if ( null === $policy ) {
				unset( $overrides[ $id ] );
			} else {
				$overrides[ $id ] = $policy + ( $overrides[ $id ] ?? array() );
			}
		}
		studio_sync_chat( $chat, $policies, $overrides );
		update_option( $key, $overrides, false );
	}
	$defaults = $channel ? array_column( studio_run( 'agents/list-members', array( 'scope' => array( 'type' => 'channel', 'id' => $channel ) ) )['members'], 'overrides', 'member' ) : array();
	$defaults_at_home = AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Conversation_Member_Store::site_policy();
	$members = array();
	foreach ( $policies as $id => $base ) {
		if ( null === $base ) {
			continue;
		}
		$local = $overrides[ $id ] ?? array();
		$member = 'agent:' . $id;
		$starter = 'studio' === $id ? array( 'respond' => 'always' ) : array();
		if ( 'studio' === $id && $local_channel ) {
			// Only Studio's Members list knows this one: see $studio_fallback.
			$base += array( 'respond' => 'fallback' );
		}
		$policy = $local + $base + ( $defaults[ $member ] ?? array() ) + $starter + $defaults_at_home;
		$members[ $id ] = array( 'policy' => (object) $policy, 'overrides' => (object) $local );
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
		'schedule' => $flow['scheduling_config']['cron_expression'],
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
	$schedule = array( 'interval' => 'cron', 'cron_expression' => $input['schedule'] );
	$source   = $input['source'] ?? null;
	$reads    = $source ? studio_describe_source( $source )['reads'] : null;
	$flow     = isset( $input['id'] ) ? studio_get_automation( $input['id'] ) : null;
	if ( $flow && $source == $flow['source'] ) {
		$old  = $flow['scheduling_config'];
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
		$next  = static fn( $after ) => DataMachine\\Engine\\Scheduling\\FlowRoutines::next_cron_run( $input['preview'], $after );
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
	$id      = $flow['flow_id'];
	$pending = AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::backend()->pending_by_routine();
	ActionScheduler::runner()->process_action( $pending[ 'flow-' . $id ][0], 'WordPress Studio' );
	return ! str_starts_with( studio_continue_run( $id ), 'completed' );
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
		// Whatever stopped this turn stops those waiting behind it.
		while ( 'completed' !== $ended['status'] && $turns ) {
			studio_run( 'agents/set-chat-run-status', $claim( array_shift( $turns ) ) + array( 'status' => 'cancelled' ) );
		}
	}

	$chat = $input['chat'] ?? '';
	// Not there once it's deleted.
	$automation = isset( $input['automation'] ) ? studio_get_automations()[ $input['automation'] ] ?? null : null;
	$due        = false;
	if ( $automation && $ended ) {
		studio_continue_run( $automation['flow_id'] );
	}
	if ( isset( $input['message'] ) || ( $automation && ! $ended ) ) {
		$channel = studio_sync_channel( $bots, $input['channelId'] ?? '' )['id'];
		// An automation has a chat of its own here, where bots follow what's set in the one it writes in.
		$chat = $automation ? $automation['sends']['session_id'] : studio_home_chat( $input, $channel );
		$set_in = $automation ? studio_home_chat( array( 'session' => $automation['scheduling_config']['studio']['chat'] ) ) : $chat;
		$policies = studio_chat_policies( $bots, $input['site'] ?? '', $input['siteBots'] ?? array() );
		$overrides = get_option( 'studio_chat_policy_' . $set_in, array() );
		$studio_fallback = empty( $input['channelId'] ) ? empty( $overrides['studio'] ) : ! isset( $overrides['studio']['respond'] );
		if ( ! empty( $input['channelId'] ) && $studio_fallback ) {
			// In these channels Studio answers by default only if nobody else does, or when mentioned.
			$policies['studio'] = array( 'respond' => 'mention' );
		}
		studio_sync_chat( $chat, $policies, $overrides );
		if ( $automation ) {
			$due = studio_run_automation( $automation );
		} else {
			studio_run( 'agents/chat', array( 'agent' => 'studio', 'session_id' => $chat, 'message' => $input['message'], 'mentions' => $mentions( $input['mentions'] ) ) );
		}
	}
	return array( 'chat' => $chat, 'turn' => $turns[0] ?? null, 'studioFallback' => $studio_fallback ?? true ) + ( isset( $input['automation'] ) ? array(
		'due'         => $due,
		// It failed before its message to the bot.
		'unread'      => $due && ! $turns && $automation['source'] && empty( datamachine_get_engine_data( (int) studio_get_runs( $automation['flow_id'] )[0]['job_id'] )['message_run'] ),
		'paused'      => $automation && ( $due || $ended ) && studio_pause_failing( $automation ),
		'automations' => studio_list_automations(),
	) : array() );
}
`;
