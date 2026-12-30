import { reviewBlockMarkup } from '../block-markup';
import { toText } from '../bytes';
import { linkMenuItems } from '../menu-links';
import { findTitlelessTemplates } from '../page-template';
import { isSharedPostType, linkSectionsToHome } from '../section-links';
import { runSiteWpCli, type SiteAccess } from '../site-access';

const UNSUPPORTED_WP_CLI_POST_CONTENT_MESSAGE =
	'Unsupported `--post_content` value: `wp_cli` does not run in a shell. Do not use `$(cat file)` or backticks. Pass the literal post content directly, or write large content to a scratch file inside the site directory and pass its path as a positional argument (`wp post create <file>`).';

function getPostContentArg( args: string[] ): string | undefined {
	const contentArg = args.find( ( arg ) => arg.startsWith( '--post_content=' ) );
	if ( ! contentArg ) {
		return undefined;
	}

	return contentArg.slice( '--post_content='.length );
}

export function getUnsupportedWpCliPostContentMessage( args: string[] ): string | null {
	const isPostCommand =
		args[ 0 ] === 'post' && ( args[ 1 ] === 'create' || args[ 1 ] === 'update' );
	if ( ! isPostCommand ) {
		return null;
	}

	const postContent = getPostContentArg( args );
	if ( postContent === undefined ) {
		return null;
	}

	const trimmedContent = postContent.trim();
	const hasCatCommandSubstitution =
		/^[`'"]?\$\(\s*cat\b[\s\S]*$/.test( trimmedContent ) ||
		/^[`'"]?`cat\b[\s\S]*$/.test( trimmedContent );

	if ( hasCatCommandSubstitution ) {
		return UNSUPPORTED_WP_CLI_POST_CONTENT_MESSAGE;
	}

	// WP-CLI saves a path given as `--post_content` as the content itself and
	// reports success, which wipes the post.
	if ( /^[^\s<]+\.(html?|txt|md|json)(\s+--\S+)*$/i.test( trimmedContent ) ) {
		return 'Nothing was saved: `--post_content` takes the content itself, not a file path. To save the content of a file, pass its path as a positional argument: `post create <file>` or `post update <id> <file>`.';
	}

	// Block markup and HTML never start with `{`, so content that does is JSON,
	// such as a Global Styles post. WordPress ignores JSON post content that
	// does not parse, while WP-CLI still saves it and reports success.
	if ( trimmedContent.startsWith( '{' ) ) {
		try {
			JSON.parse( trimmedContent );
		} catch ( error ) {
			const reason = error instanceof Error ? error.message : String( error );
			return `Nothing was saved: \`--post_content\` starts with \`{\` but is not valid JSON (${ reason }). WordPress ignores JSON post content that does not parse.`;
		}
	}

	return null;
}

/** Review the content being sent to each post, without rewriting the source file. */
export async function runWithPostContentReview< T >(
	args: string[],
	site: SiteAccess,
	run: ( args: string[] ) => Promise< T >,
	notes: string[],
	signal?: AbortSignal
): Promise< T[] > {
	const [ command, action ] = args;
	if ( command !== 'post' || ( action !== 'create' && action !== 'update' ) ) {
		return [ await run( args ) ];
	}
	const positional = args.slice( 2 ).filter( ( arg ) => ! arg.startsWith( '--' ) );
	const file =
		action === 'create' ? positional[ 0 ] : positional.find( ( arg ) => ! /^\d+$/.test( arg ) );
	const ids = action === 'update' ? positional.filter( ( arg ) => /^\d+$/.test( arg ) ) : [];
	if ( file === '-' || ( action === 'update' && ! ids.length ) ) {
		return [ await run( args ) ];
	}
	const content = file
		? toText( await site.files.read( site.resolve( file ) ) )
		: getPostContentArg( args );
	if ( ! content || ! /<!--\s*wp:/.test( content ) ) {
		return [ await run( args ) ];
	}
	const urlArgs = args.filter( ( arg ) => arg.startsWith( '--url=' ) );
	const sections = linkSectionsToHome( content );
	const shared =
		sections.content !== content &&
		isSharedPostType(
			ids.length
				? (
						await runSiteWpCli(
							site,
							[ 'post', 'get', ids[ 0 ], '--field=post_type', ...urlArgs ],
							signal
						)
				  ).trim()
				: args.find( ( arg ) => arg.startsWith( '--post_type=' ) )?.slice( '--post_type='.length )
		);
	notes.push( ...( shared ? sections.notes : [] ) );
	const linked = await linkMenuItems( site, shared ? sections.content : content );
	notes.push( ...linked.notes );
	const reviewed = await Promise.all(
		( ids.length ? ids : [ undefined ] ).map( async ( id ) => {
			const previous = id
				? await runSiteWpCli(
						site,
						[ 'post', 'get', id, '--field=post_content', ...urlArgs ],
						signal
				  )
				: '';
			const review = await reviewBlockMarkup(
				site,
				id ? `Post ${ id }` : file ?? 'New post',
				linked.content,
				previous
			);
			return review;
		} )
	);
	notes.push( ...reviewed.flatMap( ( review ) => review.notes ) );
	const templates = await findTitlelessTemplates(
		site,
		args,
		content,
		ids.length ? ids.map( Number ) : [ 0 ]
	);
	templates.forEach( ( template, index ) => {
		if ( template ) {
			notes.push(
				`${
					ids.length ? `Page ${ ids[ index ] }` : 'The new page'
				} has its own h1, so it was saved with the "${ template }" template, which leaves out the page title.`
			);
		}
	} );
	const runReviewed = ( reviewedArgs: string[], fixed: string, template?: string ) => {
		const commandArgs = template
			? [ ...reviewedArgs, `--page_template=${ template }` ]
			: reviewedArgs;
		if ( fixed === content ) {
			return run( commandArgs );
		}
		return file
			? site.withDraft( fixed, ( draft ) =>
					run( commandArgs.map( ( arg, i ) => ( i >= 2 && arg === file ? draft : arg ) ) )
			  )
			: run(
					commandArgs.map( ( arg ) =>
						arg.startsWith( '--post_content=' ) ? `--post_content=${ fixed }` : arg
					)
			  );
	};
	if (
		reviewed.every(
			( review, index ) =>
				review.content === reviewed[ 0 ].content && templates[ index ] === templates[ 0 ]
		)
	) {
		return [ await runReviewed( args, reviewed[ 0 ].content, templates[ 0 ] ) ];
	}
	// A block can be unchanged on one post but new to another, and so can the page's template.
	const results: T[] = [];
	for ( const [ index, id ] of ids.entries() ) {
		results.push(
			await runReviewed(
				[
					...args.slice( 0, 2 ),
					id,
					...args.slice( 2 ).filter( ( arg ) => ! ids.includes( arg ) ),
				],
				reviewed[ index ].content,
				templates[ index ]
			)
		);
	}
	return results;
}
