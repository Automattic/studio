// Runs in the home on every request, so its chats keep their members and policies.
export const HOME_MU_PLUGIN = `<?php
// Written by WordPress Studio.
add_filter( 'agents_api_enable_default_conversation_store', static fn() => 'table' );
`;

// Printed around the answer, which plugins may print notices before.
export const ANSWER_MARKER = '<studio-organization>';

const PRELUDE = `
$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
wp_set_current_user( (int) ( $admins[0] ?? 0 ) );
$run = static function ( $name, $input ) {
	$result = wp_get_ability( $name )->execute( $input );
	if ( is_wp_error( $result ) ) {
		WP_CLI::error( $name . ': ' . $result->get_error_message() );
	}
	return $result;
};
$answer = static function ( $value ) {
	echo '${ ANSWER_MARKER }' . wp_json_encode( $value ) . '${ ANSWER_MARKER }';
};
// The home's default agent is Studio's own, named after its administrator.
$bots = array_filter( $run( 'datamachine/list-agents', array() )['agents'] ?? array(), static fn( $agent ) => 'studio' !== $agent['agent_slug'] );
`;

export const LIST_BOTS = `${ PRELUDE }
// The avatar as a data: URL, read from the uploads folder: the home isn't served.
$icon = static function ( $url ) {
	$uploads = wp_get_upload_dir();
	if ( ! str_starts_with( $url, $uploads['baseurl'] . '/' ) ) {
		return '';
	}
	$file  = $uploads['basedir'] . substr( $url, strlen( $uploads['baseurl'] ) );
	$type  = (string) wp_check_filetype( $file )['type'];
	$image = is_file( $file ) && filesize( $file ) <= 256 * KB_IN_BYTES ? file_get_contents( $file ) : '';
	return str_starts_with( $type, 'image/' ) && $image ? "data:$type;base64," . base64_encode( $image ) : '';
};
$answer( array_values( array_map( static function ( $bot ) use ( $run, $icon ) {
	$files = $run( 'datamachine/list-injectable-memory-files', array( 'agent_id' => $bot['agent_id'], 'user_id' => get_current_user_id() ) );
	$agent = $run( 'datamachine/get-agent', array( 'agent_id' => $bot['agent_id'] ) )['agent'] ?? array();
	return array(
		'id'    => $bot['agent_slug'],
		'name'  => $bot['agent_name'],
		'icon'  => $icon( $files['agent']['icon_url'] ?? '' ),
		'model' => (string) ( $agent['agent_config']['default_model'] ?? '' ),
		'files' => $files['files'] ?? array(),
	);
}, $bots ) ) );
`;

// Ends the turn that ran, sends the message if there is one, and answers with the next turn. The
// home decides who takes it, from the chat's members, their response policies and the mentions;
// Studio runs it, so the home only hands it over.
export const TAKE_TURN = `${ PRELUDE }
$input = json_decode( file_get_contents( getenv( 'STUDIO_ORGANIZATION_INPUT' ) ), true );
$turns = array();
add_filter( 'wp_agent_chat_handler', static function () use ( &$turns ) {
	return static function ( $turn ) use ( &$turns ) {
		$turns[] = array( 'agent' => $turn['agent'], 'runId' => $turn['run_id'], 'claimToken' => $turn['_agents_run_claim_token'] );
		return array( 'session_id' => $turn['session_id'], 'reply' => '', 'status' => 'pending', 'completed' => false );
	};
}, 1000 );
$mentions = static fn( $ids ) => array_map( static fn( $id ) => array( 'type' => 'agent', 'id' => $id ), $ids );

$ended = $input['ended'] ?? null;
if ( $ended ) {
	$claim = static fn( $turn ) => array( 'run_id' => $turn['runId'], 'claim_token' => $turn['claimToken'] );
	if ( ! empty( $ended['reply'] ) ) {
		$run( 'agents/append-chat-run-messages', $claim( $ended['turn'] ) + array(
			'messages' => array( array( 'role' => 'assistant', 'content' => $ended['reply'], 'metadata' => array( 'mentions' => $mentions( $ended['mentions'] ) ) ) ),
		) );
	}
	$status = $claim( $ended['turn'] ) + array( 'status' => $ended['status'] );
	if ( 'completed' === $ended['status'] ) {
		$run( 'agents/set-chat-run-status', $status );
	} else {
		// Its lease may have ended it already, when Studio quit during the turn.
		wp_get_ability( 'agents/set-chat-run-status' )->execute( $status );
	}
	// Whatever stopped this turn stops those waiting behind it.
	while ( 'completed' !== $ended['status'] && $turns ) {
		$run( 'agents/set-chat-run-status', $claim( array_shift( $turns ) ) + array( 'status' => 'cancelled' ) );
	}
}

$chat = $input['chat'] ?? '';
if ( isset( $input['message'] ) ) {
	$channel = (string) get_option( 'studio_channel', '' );
	if ( '' === $channel ) {
		// The agent a channel is created with answers every message that mentions no one.
		$channel = (string) $run( 'agents/create-channel', array( 'name' => 'General', 'agent' => 'studio' ) )['channel']['id'];
		update_option( 'studio_channel', $channel );
	}
	$scope   = array( 'type' => 'channel', 'id' => $channel );
	$members = array_column( $run( 'agents/list-members', array( 'scope' => $scope ) )['members'], 'member' );
	$known   = array_map( static fn( $bot ) => 'agent:' . $bot['agent_slug'], $bots );
	foreach ( array_diff( $members, $known, array( 'agent:studio' ) ) as $gone ) {
		if ( str_starts_with( $gone, 'agent:' ) ) {
			$run( 'agents/update-member', array( 'scope' => $scope, 'member' => $gone, 'operation' => 'remove' ) );
		}
	}
	// A bot added later answers when mentioned. Policies already set stay as they are.
	foreach ( array_diff( $known, $members ) as $new ) {
		$run( 'agents/update-member', array( 'scope' => $scope, 'member' => $new, 'operation' => 'set', 'policy' => array( 'respond' => 'mention' ) ) );
	}
	if ( '' === $chat ) {
		$chat = $run( 'agents/create-conversation-session', array( 'agent' => 'studio', 'session_owner' => array( 'type' => 'channel', 'key' => $channel ) ) )['session']['session_id'];
	}
	$run( 'agents/chat', array( 'agent' => 'studio', 'session_id' => $chat, 'message' => $input['message'], 'mentions' => $mentions( $input['mentions'] ) ) );
}
$answer( array( 'chat' => $chat, 'turn' => $turns[0] ?? null ) );
`;
