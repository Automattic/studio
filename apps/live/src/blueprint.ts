import type { LiveSiteAccess } from '@studio/providers';

// A Blueprint and the address of the files its steps use, as the Blueprint Library lists them.
export interface LiveBlueprint {
	blueprint: Record< string, unknown >;
	bundleUrl?: string;
}

type Step = Record< string, unknown >;

const RUNNER = 'blueprints.phar';

// Playground's `resetData` empties these through the SQLite driver, which a WordPress.com site
// doesn't have.
const RESET = `<?php require '/wordpress/wp-load.php'; global $wpdb; foreach ( array( 'posts', 'postmeta', 'comments', 'commentmeta' ) as $table ) { $wpdb->query( "TRUNCATE TABLE {$wpdb->prefix}$table" ); }`;

/**
 * The Blueprint as the runner applies it to a WordPress.com site: WordPress and PHP are the
 * host's, and content is imported with WP-CLI's importer, since the host stops the runner's own
 * while it fetches the media. `folder` is where the Blueprint's files are on the server.
 */
export function prepareBlueprint(
	blueprint: LiveBlueprint[ 'blueprint' ],
	folder: string,
	name: string
): Record< string, unknown > {
	const { preferredVersions: _versions, features, siteOptions, ...rest } = blueprint;
	// The site keeps the name it was made with, which WordPress.com lists it under.
	const { blogname: _blogname, ...options } = ( siteOptions ?? {} ) as Step;
	const networking = ( features as { networking?: unknown } | undefined )?.networking;
	let imports = false;
	const steps = ( Array.isArray( rest.steps ) ? ( rest.steps as Step[] ) : [] ).flatMap(
		( step ): Step[] => {
			if ( step?.step === 'resetData' ) {
				return [ { step: 'runPHP', code: RESET } ];
			}
			const file = step?.step === 'importWxr' ? ( step.file as Step | undefined ) : undefined;
			if ( file?.resource !== 'bundled' || ! /^[\w./-]+$/.test( String( file.path ) ) ) {
				return [ step ];
			}
			const install = imports
				? []
				: [ { step: 'wp-cli', command: 'wp plugin install wordpress-importer --activate' } ];
			imports = true;
			const path = String( file.path ).replace( /^[./]+/, '' );
			return [
				...install,
				{ step: 'wp-cli', command: `wp import '${ folder }/${ path }' --authors=create` },
			];
		}
	);
	return {
		...rest,
		siteOptions: options,
		...( networking === undefined ? {} : { features: { networking } } ),
		steps: [
			...steps,
			...( imports
				? [ { step: 'wp-cli', command: 'wp plugin deactivate wordpress-importer --uninstall' } ]
				: [] ),
			{ step: 'setSiteOptions', options: { blogname: name } },
		],
	};
}

// Runs on the server through `wp eval-file`, with the drafts folder, the site's address and the
// address of the Blueprint's files. WordPress.com keeps WordPress apart from the site's folder,
// which the runner's own WP-CLI doesn't find: its `wp-cli` steps run Studio's instead.
const APPLY = `<?php
list( $dir, $url, $bundle ) = $args;
$work = "$dir/blueprint";
$quote = 'escapeshellarg';
if ( $bundle ) {
	$zip = new ZipArchive();
	if ( ! copy( $bundle, "$work.zip" ) || true !== $zip->open( "$work.zip" ) || ! $zip->extractTo( $work ) ) {
		WP_CLI::error( 'The files of the Blueprint could not be downloaded.' );
	}
	$zip->close();
	unlink( "$work.zip" );
}
copy( "$dir/blueprint.json", "$work/blueprint.json" );
$wp = "$work/studio-wp";
file_put_contents(
	$wp,
	"#!/bin/sh\\nfor arg in \\"\\$@\\"; do\\n\\tshift\\n\\tcase \\"\\$arg\\" in --path=*) ;; *) set -- \\"\\$@\\" \\"\\$arg\\" ;; esac\\ndone\\nexec "
	. $quote( PHP_BINARY ) . ' -d memory_limit=-1 ' . $quote( realpath( $GLOBALS['argv'][0] ) )
	. ' --path=' . $quote( ABSPATH ) . " \\"\\$@\\"\\n"
);
chmod( $wp, 0755 );
file_put_contents(
	"$work/studio-prepend.php",
	'<?php $GLOBALS["wp_filter"]["blueprint.resolved"][10][] = array( "function" => function ( $blueprint ) {
	foreach ( $blueprint["additionalStepsAfterExecution"] ?? array() as $index => $step ) {
		if ( is_array( $step ) && "wp-cli" === ( $step["step"] ?? "" ) ) {
			$blueprint["additionalStepsAfterExecution"][ $index ]["wpCliPath"] = ' . var_export( $wp, true ) . ';
		}
	}
	return $blueprint;
}, "accepted_args" => 1 );'
);
passthru(
	$quote( PHP_BINARY ) . ' -d auto_prepend_file=' . $quote( "$work/studio-prepend.php" )
	. ' ' . $quote( "$dir/${ RUNNER }" ) . ' exec ' . $quote( "$work/blueprint.json" )
	. ' --mode=apply-to-existing-site --site-url=' . $quote( $url )
	. ' --site-path=' . $quote( dirname( WP_CONTENT_DIR ) ) . ' --wp-core-path=' . $quote( rtrim( ABSPATH, '/' ) )
	. ' --db-host=' . $quote( DB_HOST ) . ' --db-user=' . $quote( DB_USER )
	. ' --db-pass=' . $quote( DB_PASSWORD ) . ' --db-name=' . $quote( DB_NAME ) . ' 2>&1',
	$code
);
exec( 'rm -rf ' . $quote( $work ) . ' ' . $quote( "$dir/blueprint.json" ) . ' ' . $quote( "$dir/${ RUNNER }" ) . ' ' . $quote( "$dir/apply-blueprint.php" ) );
WP_CLI::halt( $code );
`;

// The runner reports as JSON lines: its errors are the ones to show, without the pages WordPress
// prints when a step's PHP fails.
function runnerError( output: string ): string | undefined {
	const errors = output.split( '\n' ).flatMap( ( line ) => {
		try {
			const event = JSON.parse( line );
			return event?.type === 'error' && typeof event.message === 'string' ? [ event.message ] : [];
		} catch {
			return [];
		}
	} );
	const text = textOutsideTags( errors.join( '\n' ) )
		.replace( /[<>\t ]+/g, ' ' )
		.trim();
	return text ? text.slice( 0, 1500 ) : undefined;
}

// What a page says, without its tags or the contents of its style and script elements.
export function textOutsideTags( html: string ): string {
	let hidden = false;
	return html
		.split( /<([^<>]*)>/ )
		.filter( ( part, index ) => {
			if ( index % 2 === 0 ) return ! hidden;
			if ( /^\/?(style|script)\b/i.test( part ) ) hidden = ! part.startsWith( '/' );
			return false;
		} )
		.join( ' ' );
}

// Applies a Blueprint to a site that was just made, on its server, with Studio's Blueprint runner.
export async function applyBlueprint(
	access: LiveSiteAccess,
	{ blueprint, bundleUrl }: LiveBlueprint,
	name: string,
	runner: () => Promise< Uint8Array >
): Promise< void > {
	if ( bundleUrl && ! bundleUrl.startsWith( 'https://' ) ) {
		throw new Error( 'The files of this Blueprint aren’t at a secure address.' );
	}
	const { drafts, files } = access;
	const work = `${ drafts }/blueprint`;
	await files.mkdir( work );
	await files.write( `${ drafts }/${ RUNNER }`, await runner() );
	await files.write(
		`${ drafts }/blueprint.json`,
		JSON.stringify( prepareBlueprint( blueprint, work, name ) )
	);
	await files.write( `${ drafts }/apply-blueprint.php`, APPLY );
	const result = await access.wpCli( [
		'eval-file',
		`${ drafts }/apply-blueprint.php`,
		drafts,
		access.url,
		bundleUrl ?? '',
	] );
	if ( result.exitCode !== 0 ) {
		throw new Error(
			runnerError( result.stdout ) ??
				( result.stderr.trim() || `The Blueprint runner ended with ${ result.exitCode }.` )
		);
	}
}
