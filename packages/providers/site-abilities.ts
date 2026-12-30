import { SITE_USER_PHP } from './site-agent';

// Running a WordPress site's own Agents API abilities as the user's WordPress account there. The
// site decides what that account may do.

// Runs PHP on the site as `SiteAgentAccess.runPhp` does.
export type RunSitePhp = ( php: string ) => Promise< unknown >;

// PHP that prints an ability's result. The input travels as data, never as PHP.
function abilityCall( name: string, input: object ): string {
	const encoded = Buffer.from( JSON.stringify( input ) ).toString( 'base64' );
	return `$run( '${ name }', json_decode( base64_decode( '${ encoded }' ), true ) )`;
}

export function abilityPhp( name: string, input: object ): string {
	return `echo json_encode( ${ abilityCall( name, input ) } );`;
}

// Runs `php` with `$run( $ability, $input )` defined, which prints an error and exits when the site
// refuses. A site without the `required` ability is outdated.
export function runSiteAbilities(
	required: string,
	php: string,
	runPhp: RunSitePhp
): Promise< unknown > {
	return runPhp( `$fail = static function ( $code ) {
	echo json_encode( array( 'error' => $code ) );
	exit;
};
if ( ! function_exists( 'wp_get_ability' ) || ! wp_get_ability( '${ required }' ) ) {
	$fail( 'outdated_agents_api' );
}
${ SITE_USER_PHP }
if ( ! $user ) {
	$fail( 'wordpress_user' );
}
wp_set_current_user( $user->ID );
$run = static function ( $name, $input ) use ( $fail ) {
	$ability = wp_get_ability( $name );
	$result = $ability ? $ability->execute( $input ) : new WP_Error( 'outdated_agents_api' );
	if ( is_wp_error( $result ) ) {
		$fail( $result->get_error_code() );
	}
	return $result;
};
${ php }` );
}

/** Runs one ability on the site. */
export function runSiteAbility( name: string, input: object, runPhp: RunSitePhp ) {
	return runSiteAbilities( name, abilityPhp( name, input ), runPhp );
}

// Read the UTC timestamp only after the ability has authorized and returned the page.
export function runKnowledgePageAbility( input: object, runPhp: RunSitePhp ) {
	const name = 'intelligence/wiki-read';
	return runSiteAbilities(
		name,
		`$result = ${ abilityCall( name, input ) };
if ( ! empty( $result['success'] ) && isset( $result['article']['id'] ) ) {
	$result['article']['modified_gmt'] = get_post_field( 'post_modified_gmt', (int) $result['article']['id'] );
}
echo json_encode( $result );`,
		runPhp
	);
}
