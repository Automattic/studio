import { runSiteAbilities, runSiteAbility, type RunSitePhp } from '../site-abilities';
import { SITE_AGENTS_PHP } from '../site-agent';
import type { SiteInviteAccess } from '../site-invites';

// Listing a channel's invites is allowed only for someone who can invite people to it.
const LIST_PHP = `${ SITE_AGENTS_PHP }
$channels = array();
$invites = array();
$cursor = 0;
do {
	$page = $run( 'agents/list-channels', array( 'cursor' => $cursor, 'limit' => 100 ) );
	foreach ( $page['channels'] as $channel ) {
		if ( '' !== $channel['connector'] || 'channel' !== $channel['kind'] ) {
			continue;
		}
		$pending = wp_get_ability( 'agents/list-invites' )->execute( array( 'channel_id' => $channel['id'] ) );
		if ( ! is_wp_error( $pending ) ) {
			$channels[] = array( 'id' => $channel['id'], 'name' => $channel['name'] );
			$invites = array_merge( $invites, $pending['invites'] );
		}
	}
	$cursor = $page['next_cursor'];
} while ( $cursor );
$all = defined( 'WP_Agent_Access::ALL_AGENTS' ) && current_user_can( 'manage_options' );
echo json_encode( array( 'agents' => $agents, 'canInviteToAll' => $all, 'channels' => $channels, 'invites' => $invites ) );`;

export function sshInviteAccess( runPhp: RunSitePhp ): SiteInviteAccess {
	return {
		list: () => runSiteAbilities( 'agents/create-invite', LIST_PHP, runPhp ),
		runAbility: ( name, input ) => runSiteAbility( name, input, runPhp ),
	};
}
