import { __, sprintf } from '@wordpress/i18n';
import type { PushChanges } from '@studio/providers';

const quoted = ( value: string | null ) =>
	/* translators: %s: the value of a site setting, such as its title */
	value ? sprintf( __( '“%s”' ), value ) : __( 'empty' );

function describeOption( { name, before, after }: PushChanges[ 'options' ][ number ] ): string {
	const from = quoted( before );
	const to = quoted( after );
	switch ( name ) {
		case 'blogname':
			/* translators: 1: the old site title, 2: the new one */
			return sprintf( __( 'Site title changed from %1$s to %2$s.' ), from, to );
		case 'blogdescription':
			/* translators: 1: the old tagline, 2: the new one */
			return sprintf( __( 'Tagline changed from %1$s to %2$s.' ), from, to );
		case 'admin_email':
			/* translators: 1: the old email address, 2: the new one */
			return sprintf( __( 'Administration email changed from %1$s to %2$s.' ), from, to );
		case 'stylesheet':
			/* translators: 1: the folder name of the old theme, 2: of the new one */
			return sprintf( __( 'Theme changed from %1$s to %2$s.' ), from, to );
		case 'default_comment_status':
			return after === 'open'
				? __( 'Comments are now open by default on new posts.' )
				: __( 'Comments are now closed by default on new posts.' );
		default:
			/* translators: 1: the name of a WordPress option, 2: its old value, 3: its new value */
			return sprintf( __( '%1$s changed from %2$s to %3$s.' ), name, from, to );
	}
}

function getContentLabel( type: string ): string {
	switch ( type ) {
		case 'post':
			return __( 'Posts' );
		case 'page':
			return __( 'Pages' );
		case 'attachment':
			return __( 'Media' );
		case 'comment':
			return __( 'Comments' );
		case 'category':
			return __( 'Categories' );
		case 'post_tag':
			return __( 'Tags' );
		case 'nav_menu_item':
			return __( 'Menu items' );
		case 'wp_navigation':
			return __( 'Navigation menus' );
		case 'wp_template':
			return __( 'Templates' );
		case 'wp_template_part':
			return __( 'Template parts' );
		case 'wp_block':
			return __( 'Patterns' );
		case 'wp_global_styles':
			return __( 'Styles' );
		default:
			return type;
	}
}

function describeContent( {
	type,
	added,
	updated,
	removed,
}: PushChanges[ 'content' ][ number ] ): string {
	const counts = [
		/* translators: %d: how many items, such as posts */
		added && sprintf( __( '%d added' ), added ),
		/* translators: %d: how many items, such as posts */
		updated && sprintf( __( '%d updated' ), updated ),
		/* translators: %d: how many items, such as posts */
		removed && sprintf( __( '%d removed' ), removed ),
	].filter( Boolean );
	/* translators: 1: a kind of content, such as Posts, 2: counts, such as "2 added, 1 removed" */
	return sprintf( __( '%1$s: %2$s.' ), getContentLabel( type ), counts.join( ', ' ) );
}

const pluginNames = ( files: string[] ) =>
	files.map( ( file ) => file.split( '/' )[ 0 ].replace( /\.php$/, '' ) ).join( ', ' );

// What a push changed on the live site, one sentence for each change.
export function describePushChanges( { options, plugins, content }: PushChanges ): string[] {
	return [
		...options.map( describeOption ),
		...( plugins.activated.length
			? /* translators: %s: plugin folder names, comma-separated */
			  [ sprintf( __( 'Plugins activated: %s.' ), pluginNames( plugins.activated ) ) ]
			: [] ),
		...( plugins.deactivated.length
			? /* translators: %s: plugin folder names, comma-separated */
			  [ sprintf( __( 'Plugins deactivated: %s.' ), pluginNames( plugins.deactivated ) ) ]
			: [] ),
		...content.map( describeContent ),
	];
}

// The same for the terminal and the agent, which also hear that nothing changed.
export function withPushChanges( message: string, changes: PushChanges | undefined ): string {
	if ( ! changes ) {
		return message;
	}
	const lines = describePushChanges( changes );
	return lines.length
		? [
				message,
				__( 'Changed on the live site:' ),
				...lines.map( ( line ) => `- ${ line }` ),
		  ].join( '\n' )
		: `${ message }\n${ __( 'The live site’s settings and content were already the same.' ) }`;
}
