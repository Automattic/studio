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
	add_action( 'wp_loaded', static function () {
		$level = ob_get_level();
		ob_start();
		try {
			$input  = json_decode( file_get_contents( 'php://input' ), true );
			$answer = array( 'result' => match ( $input['do'] ) {
				'bots'   => studio_list_bots(),
				'save'   => studio_save_bot( $input ),
				'delete' => studio_delete_bot( $input['id'] ),
				'memory' => studio_save_memory( $input ),
				'knowledge' => studio_use_knowledge( $input ),
				'automations' => studio_change_automations( $input ),
				'turn'   => studio_take_turn( $input ),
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

function studio_get_agents() {
	$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
	wp_set_current_user( (int) ( $admins[0] ?? 0 ) );
	return array_column( studio_run( 'datamachine/list-agents', array() )['agents'] ?? array(), null, 'agent_slug' );
}

// The home's default agent is Studio's own, named after its administrator.
function studio_get_bots() {
	return array_diff_key( studio_get_agents(), array( 'studio' => 1 ) );
}

// The channel the chats are in, with every bot as a member. Resolves with its id and each member's
// response policy.
function studio_sync_channel( $bots ) {
	$channel = (string) get_option( 'studio_channel', '' );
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
	// A bot added later answers when mentioned. Policies already set stay as they are.
	foreach ( array_diff( $known, array_keys( $policies ) ) as $new ) {
		$policies[ $new ] = array( 'respond' => 'mention' );
		studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $new, 'operation' => 'set', 'policy' => $policies[ $new ] ) );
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

function studio_read_bot_model( $agent_id ) {
	$config = studio_read_config( $agent_id );
	$model  = array( 'provider' => (string) ( $config['default_provider'] ?? '' ), 'model' => (string) ( $config['default_model'] ?? '' ) );
	$home   = DataMachine\\Core\\PluginSettings::getModelForMode( 'chat' );
	return $model + ( $home['provider'] && $home['model'] ? array( 'fallback' => $home ) : array() );
}

// The model a bot runs on. Without one, it's the home's default.
function studio_save_bot_model( $agent_id, $input ) {
	$config = studio_read_config( $agent_id );
	$model  = empty( $input['model'] ) ? array() : array( 'default_provider' => $input['provider'] ?? '', 'default_model' => $input['model'] );
	$wanted = $model + array_diff_key( $config, array( 'default_provider' => 1, 'default_model' => 1 ) );
	if ( $wanted != $config ) {
		studio_run( 'datamachine/update-agent', array( 'agent_id' => $agent_id, 'agent_config' => $wanted ) );
	}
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
		$files = studio_list_files( $bot['agent_id'] );
		return array(
			'id'    => $bot['agent_slug'],
			'name'  => $bot['agent_name'],
			'job'   => studio_read_instructions( $bot['agent_id'], 'Job' ),
			'icon'  => $icon( $files['agent']['icon_url'] ?? '' ),
			'files' => $files['files'] ?? array(),
		) + studio_read_bot_model( $bot['agent_id'] )
			+ studio_read_answers( $policies[ 'agent:' . $bot['agent_slug'] ] )
			+ ( isset( $sites[ $bot['agent_slug'] ] ) ? array( 'sites' => $sites[ $bot['agent_slug'] ] ) : array() );
	}, $bots ) );
	// Studio's own agent follows its policy like the others.
	$studio = studio_get_agents()['studio'];
	// Data Machine's starter text says it manages this WordPress.
	if ( str_starts_with( studio_read_instructions( $studio['agent_id'], 'Identity' ), 'You are **' . $studio['agent_name'] . '**, an AI assistant managing' ) ) {
		studio_write_instructions( $studio['agent_id'], 'Identity', 'WordPress Studio gives you your instructions. What this file says adds to them.' );
	}
	$listed[] = array( 'id' => 'studio', 'name' => 'WordPress Studio', 'files' => studio_list_files( $studio['agent_id'] )['files'] ?? array() )
		+ studio_read_bot_model( $studio['agent_id'] )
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
		studio_save_bot_model( studio_get_agents()['studio']['agent_id'], $input );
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
		studio_save_bot_model( $bot['agent_id'], $input );
		studio_save_bot_sites( $input['id'], $input['sites'] ?? array() );
		return studio_list_bots();
	}
	// 'studio' is taken by Studio's own agent. A name without Latin letters has no slug of its own.
	$taken = array_merge( array( 'studio' ), array_column( studio_get_bots(), 'agent_slug' ) );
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
		studio_save_bot_model( $agent_id, $input );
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

// Finds, reads, adds or changes a document, as the bot that asks.
function studio_use_knowledge( $input ) {
	studio_get_agents();
	// A document names the bot that changed it. One that lives on a site isn't an agent here, and
	// Data Machine names Studio's own after this WordPress.
	$agents = WP_Agents_Registry::get_instance();
	if ( $agents->is_registered( $input['id'] ) ) {
		$agents->unregister( $input['id'] );
	}
	$agents->register( $input['id'], array( 'label' => $input['name'] ) );
	add_filter( 'agents_api_execution_principal', static fn() => AgentsAPI\\AI\\WP_Agent_Execution_Principal::user_session( get_current_user_id(), $input['id'] ) );
	// Intelligence 2.0.1 saves the text as it is, and WordPress then removes its backslashes.
	add_filter( 'wp_insert_post_data', static fn( $post ) => 'wiki' === $post['post_type'] ? array( 'post_content' => wp_slash( $post['post_content'] ) ) + $post : $post );
	$document = (string) ( $input['document'] ?? '' );
	$all      = static fn() => array_map( static fn( $post ) => array( 'id' => $post->ID, 'title' => $post->post_title ), get_posts( array( 'post_type' => 'wiki', 'numberposts' => 200, 'orderby' => 'title', 'order' => 'ASC' ) ) );

	if ( ! isset( $input['content'] ) ) {
		if ( '' !== $document ) {
			$article = studio_run_wiki( 'read', array( 'slug' => $document ) )['article'];
			$editor  = $article['last_editor'] ?? array();
			return array( 'title' => $article['title'], 'content' => $article['content'], 'changed' => $article['modified'], 'changedBy' => $editor['bot']['label'] ?? 'the user' );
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
				throw new Exception( 'Document ' . $known['id'] . ' already has that title. Change it instead.' );
			}
		}
		$saved = studio_run_wiki( 'create', array( 'title' => $title, 'content' => $input['content'] ) );
	} elseif ( isset( $input['find'] ) ) {
		$saved = studio_run_wiki( 'patch', array( 'slug' => $document, 'find' => $input['find'], 'replace' => $input['content'] ) );
	} else {
		$saved = studio_run_wiki( 'update', array( 'slug' => $document ) + array_intersect_key( $input, array( 'title' => 1, 'content' => 1 ) ) );
	}
	return array( 'id' => $saved['article']['id'], 'title' => $saved['article']['title'] );
}

function studio_delete_bot( $id ) {
	studio_run( 'datamachine/delete-agent', array( 'agent_id' => studio_find_bot( $id )['agent_id'], 'delete_files' => true ) );
	// A later bot can get the same slug.
	studio_save_bot_sites( $id, array() );
	foreach ( studio_get_automations() as $automation ) {
		if ( $id === $automation['bot'] ) {
			studio_delete_automation( $automation['id'] );
		}
	}
	return studio_list_bots();
}

// Adds the bots that live on the chat's site, each with the response policy its site last gave. The
// home's own bots that are only on other sites never answer in this chat.
function studio_sync_chat( $chat, $bots, $site, $site_bots ) {
	$scope = array( 'type' => 'session', 'id' => $chat );
	$known = array_column( studio_run( 'agents/list-members', array( 'scope' => $scope ) )['members'], null, 'member' );
	$sites = get_option( 'studio_bot_sites', array() );
	$never = array( 'respond' => 'never' );
	foreach ( $bots as $bot ) {
		$member = 'agent:' . $bot['agent_slug'];
		$away   = isset( $sites[ $bot['agent_slug'] ] ) && ! in_array( $site, $sites[ $bot['agent_slug'] ], true );
		if ( $away !== ( ( $known[ $member ]['overrides'] ?? array() ) == $never ) ) {
			// Without its own policy here, it follows the channel's again.
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member ) + ( $away ? array( 'operation' => 'set', 'policy' => $never ) : array( 'operation' => 'remove' ) ) );
		}
	}
	foreach ( $site_bots as $bot ) {
		$member = 'agent:' . $bot['id'];
		$policy = $bot['policy'] + array( 'respond' => 'mention' );
		if ( ! isset( $known[ $member ] ) || ( $known[ $member ]['overrides'] ?? array() ) != $policy ) {
			studio_run( 'agents/update-member', array( 'scope' => $scope, 'member' => $member, 'operation' => 'set', 'policy' => $policy ) );
		}
	}
}

// A bot's automations: Agents API routines, which Action Scheduler keeps the time of. They're
// registered on each request that needs them, as Agents API expects.
function studio_get_automations() {
	return get_option( 'studio_automations', array() );
}

function studio_routines() {
	foreach ( studio_get_automations() as $automation ) {
		$routine = wp_register_routine( $automation['id'], array(
			'label'      => $automation['name'],
			'agent'      => $automation['bot'],
			'expression' => $automation['schedule'],
			'timezone'   => $automation['timezone'],
			'prompt'     => $automation['message'],
			'session_id' => $automation['session'],
		) );
		if ( is_wp_error( $routine ) ) {
			throw new Exception( $routine->get_error_message() );
		}
	}
	return AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::backend();
}

function studio_list_automations() {
	$automations = studio_get_automations();
	$backend     = studio_routines();
	$next        = $backend->next_runs( array_keys( $automations ) );
	return array_values( array_map( static fn( $automation ) => array_diff_key( $automation, array( 'session' => 1 ) ) + array(
		'paused' => $backend->is_paused( $automation['id'] ),
		'next'   => $next[ $automation['id'] ] ?? null,
	), $automations ) );
}

function studio_store_automation( $automation ) {
	update_option( 'studio_automations', array( $automation['id'] => $automation ) + studio_get_automations(), false );
}

function studio_delete_automation( $id ) {
	studio_routines();
	AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::unregister( $id );
	update_option( 'studio_automations', array_diff_key( studio_get_automations(), array( $id => 1 ) ), false );
}

// Lists the automations after a change, or says when a schedule would run.
function studio_change_automations( $input ) {
	studio_get_agents();
	if ( isset( $input['preview'] ) ) {
		$cron  = 'AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Cron';
		$first = $cron::is_valid( $input['preview'] ) ? $cron::next( $input['preview'], $input['timezone'], time() ) : null;
		return $first ? array( $first, $cron::next( $input['preview'], $input['timezone'], $first ) ) : array();
	}
	if ( isset( $input['delete'] ) ) {
		studio_delete_automation( $input['delete'] );
	}
	if ( isset( $input['save'] ) ) {
		$automation = $input['save'] + ( studio_get_automations()[ $input['save']['id'] ?? '' ] ?? array( 'id' => wp_generate_uuid4(), 'failures' => 0 ) );
		if ( ! isset( $automation['session'] ) ) {
			$automation['session'] = studio_create_chat( studio_sync_channel( studio_get_bots() )['id'] );
		}
		studio_store_automation( $automation );
	}
	if ( isset( $input['pause'] ) ) {
		studio_routines();
		if ( $input['pause']['paused'] ) {
			AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::pause( $input['pause']['id'] );
		} else {
			studio_store_automation( array( 'failures' => 0 ) + studio_get_automations()[ $input['pause']['id'] ] );
			AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::resume( $input['pause']['id'] );
		}
	}
	return studio_list_automations();
}

// Runs an automation that's due: Agents API sends its message to the bot, and Action Scheduler
// sets the next time. Resolves with whether it was due, which it's only once.
function studio_run_automation( $id ) {
	$backend = studio_routines();
	$next    = $backend->next_runs( array( $id ) )[ $id ] ?? null;
	if ( ! $next || $next > time() ) {
		return false;
	}
	ActionScheduler::runner()->process_action( $backend->pending_by_routine()[ $id ][0], 'WordPress Studio' );
	studio_store_automation( array( 'last' => time() ) + studio_get_automations()[ $id ] );
	return true;
}

// Pauses an automation once it has failed three times in a row. Resolves with whether it did.
function studio_count_failure( $id, $status ) {
	$automation = studio_get_automations()[ $id ] ?? null;
	if ( ! $automation || 'cancelled' === $status ) {
		return false;
	}
	$failures = 'failed' === $status ? $automation['failures'] + 1 : 0;
	studio_store_automation( array( 'failures' => $failures ) + $automation );
	if ( $failures < 3 ) {
		return false;
	}
	studio_routines();
	AgentsAPI\\AI\\Routines\\WP_Agent_Routine_Registry::pause( $id );
	return true;
}

function studio_create_chat( $channel ) {
	return studio_run( 'agents/create-conversation-session', array( 'agent' => 'studio', 'session_owner' => array( 'type' => 'channel', 'key' => $channel ) ) )['session']['session_id'];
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
			$turns[] = array( 'agent' => $turn['agent'], 'runId' => $turn['run_id'], 'claimToken' => $turn['_agents_run_claim_token'], 'judge' => ! empty( $turn['judge'] ), 'rule' => $turn['judge_criteria'] ?? '' );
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
	$id   = $input['automation'] ?? '';
	$due  = false;
	if ( isset( $input['message'] ) || ( $id && ! $ended ) ) {
		$channel = studio_sync_channel( $bots )['id'];
		if ( $id ) {
			$chat = studio_get_automations()[ $id ]['session'] ?? '';
		}
		if ( '' === $chat ) {
			$chat = studio_create_chat( $channel );
		}
		studio_sync_chat( $chat, $bots, $input['site'] ?? '', $input['siteBots'] ?? array() );
		if ( $id ) {
			$due = studio_run_automation( $id );
		} else {
			studio_run( 'agents/chat', array( 'agent' => 'studio', 'session_id' => $chat, 'message' => $input['message'], 'mentions' => $mentions( $input['mentions'] ) ) );
		}
	}
	return array( 'chat' => $chat, 'turn' => $turns[0] ?? null ) + ( $id ? array(
		'due'         => $due,
		'paused'      => studio_count_failure( $id, $due && ! $turns ? 'failed' : $ended['status'] ?? 'cancelled' ),
		'automations' => studio_list_automations(),
	) : array() );
}
`;
