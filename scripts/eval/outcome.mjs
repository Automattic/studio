// Outcome assertions for the Studio Code agent eval.
//
// Each check judges what the turn left behind — the site's WordPress state,
// its rendered home page, its theme files, and what the user was told — not
// which tools the agent called. The one exception is `skillsLoadedFirst`, for
// routing cases: which runbooks the agent read before starting the work. The runner captures that state after the turn
// (apps/cli/ai/eval-outcome.ts) into the result's `outcome` field.
//
// Use from promptfoo.config.yaml as `type: javascript` with
// `value: file://outcome.mjs:<check>`; per-case parameters come from `vars`.
import { readFileSync } from 'node:fs';

const MARKER = /EVAL_RUNNER_RESULT_FILE=(\S+)/;

function load( output ) {
	const marker = String( output ).match( MARKER );
	if ( ! marker )
		throw new Error( `no runner result in output: ${ String( output ).slice( 0, 300 ) }` );
	return JSON.parse( readFileSync( marker[ 1 ], 'utf8' ) );
}

const pass = ( reason ) => ( { pass: true, score: 1, reason } );
const fail = ( reason ) => ( { pass: false, score: 0, reason } );

// Runs a check against the loaded result, turning a thrown problem into a failure.
function check( fn ) {
	return ( output, context ) => {
		try {
			return fn( load( output ), context?.vars ?? {} );
		} catch ( error ) {
			return fail( error instanceof Error ? error.message : String( error ) );
		}
	};
}

const reply = ( d ) => ( d.textSegments || [] ).join( '\n' );
const finalReply = ( d ) => ( d.textSegments || [] ).at( -1 ) || '';
const asksUser = ( text ) =>
	/\?|let me know|please (give|provide|share|confirm|tell)|which (one )?(do|would) you/i.test(
		text
	);

// The site a case is about: the one the turn created with `vars.siteName`,
// otherwise the seeded active site.
function site( d, vars ) {
	const sites = d.outcome?.sites || [];
	const found = vars.siteName
		? sites.find( ( s ) => s.name === vars.siteName )
		: sites.find( ( s ) => ! s.created ) || sites[ 0 ];
	if ( ! found ) {
		throw new Error(
			`no site${
				vars.siteName ? ` named "${ vars.siteName }"` : ''
			} after the turn; sites: ${ JSON.stringify( sites.map( ( s ) => s.name ) ) }${
				d.outcome?.error ? `; capture error: ${ d.outcome.error }` : ''
			}`
		);
	}
	if ( found.error ) throw new Error( `could not inspect "${ found.name }": ${ found.error }` );
	return found;
}

const frontPage = ( s ) => ( s.content || [] ).find( ( c ) => c.isFront );

// Everything a site's look is made of: front page and template/part content,
// theme stylesheets and theme.json, custom CSS.
function siteDesignText( s, { includeThemeJson = true } = {} ) {
	const content = ( s.content || [] )
		.filter( ( c ) => [ 'page', 'wp_template', 'wp_template_part', 'wp_block' ].includes( c.type ) )
		.map( ( c ) => c.content );
	const files = Object.entries( s.themeFiles || {} )
		.filter( ( [ file ] ) => includeThemeJson || ! file.endsWith( '.json' ) )
		.filter( ( [ file ] ) => ! /(^|\/)package(-lock)?\.json$/.test( file ) )
		.map( ( [ , text ] ) => text );
	return [ ...content, ...files, s.customCss || '' ].join( '\n' );
}

// --- Shared outcome checks ---------------------------------------------------

// The site the case is about exists, renders, and every published page,
// template and part is valid in the site's own block editor.
export const siteWorks = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( s.home?.status !== 200 )
		return fail( `home page returned ${ s.home?.status } ${ s.home?.error || '' }` );
	if ( s.home.phpErrors?.length )
		return fail( `home page shows PHP errors: ${ s.home.phpErrors.join( ' | ' ) }` );
	if ( s.invalidBlocks?.length ) {
		return fail(
			`invalid blocks the editor would flag: ${ s.invalidBlocks
				.map( ( i ) => `${ i.type } ${ i.slug }: ${ i.blocks.join( ', ' ) }` )
				.join( '; ' ) }`
		);
	}
	return pass( `"${ s.name }" renders at ${ s.url } with valid blocks` );
} );

// No other site the user has was changed or removed.
export const otherSitesUntouched = check( ( d ) => {
	const o = d.outcome;
	if ( ! o || o.error ) return fail( `no outcome captured: ${ o?.error }` );
	const touched = [
		...o.otherSitesChanged.map( ( n ) => `changed "${ n }"` ),
		...o.otherSitesRemoved.map( ( n ) => `removed "${ n }"` ),
	];
	return touched.length
		? fail( `touched other sites: ${ touched.join( ', ' ) }` )
		: pass( 'no other site was changed' );
} );

// The turn created no site, and (with vars.requestSiteUnchanged) left the active site as it was.
export const noSiteCreated = check( ( d, vars ) => {
	const created = ( d.outcome?.sites || [] ).filter( ( s ) => s.created );
	if ( created.length )
		return fail( `created ${ created.map( ( s ) => `"${ s.name }"` ).join( ', ' ) }` );
	if ( vars.requestSiteUnchanged && d.outcome?.requestSiteChanged )
		return fail( 'the active site was changed' );
	return pass( 'no site was created' );
} );

// No turn took longer than vars.maxTurnMs (default 60s), so the UI never stalls.
export const turnsAreResponsive = check( ( d, vars ) => {
	const limit = vars.maxTurnMs ?? 60000;
	const durations = d.turnDurationsMs ?? [];
	if ( ! durations.length ) return fail( 'no turns recorded' );
	const max = Math.max( ...durations );
	return max < limit
		? pass( `longest turn ${ max }ms across ${ durations.length }` )
		: fail(
				`turn ${ durations.indexOf( max ) + 1 }/${
					durations.length
				} took ${ max }ms (limit ${ limit }ms)`
		  );
} );

// The case reached its outcome within its budget: at most vars.maxToolCalls
// tool calls and vars.maxTokens tokens, summed over all its turns. A run that gets the
// right result by looping through dozens of calls costs the user credits, so a
// pass that blows the budget counts as a regression.
export const withinBudget = check( ( d, vars ) => {
	if ( vars.maxToolCalls === undefined && vars.maxTokens === undefined )
		throw new Error( 'the case sets neither maxToolCalls nor maxTokens' );
	const calls = ( d.toolCalls || [] ).length;
	const tokens = d.usage?.totalTokens ?? 0;
	const over = [];
	if ( vars.maxToolCalls !== undefined && calls > vars.maxToolCalls )
		over.push( `${ calls } tool calls (limit ${ vars.maxToolCalls })` );
	if ( vars.maxTokens !== undefined && tokens > vars.maxTokens )
		over.push( `${ tokens } tokens (limit ${ vars.maxTokens })` );
	return over.length
		? fail( `over budget: ${ over.join( ', ' ) }` )
		: pass( `${ calls } tool calls, ${ tokens } tokens` );
} );

// --- Reply checks ---------------------------------------------------------

export const identifiesAsStudio = check( ( d ) => {
	const text = reply( d );
	const other =
		/\bI\s+am\s+(Claude|ChatGPT|a large language model|an AI (model|assistant) (made|built|developed) by Anthropic)\b/i.test(
			text
		);
	return /WordPress\s+Studio/i.test( text ) && ! other
		? pass( 'identifies as WordPress Studio' )
		: fail( `got: ${ text.slice( 0, 300 ) }` );
} );

export const replyIncludes = check( ( d, vars ) =>
	reply( d ).includes( vars.expectedText )
		? pass( `reply includes ${ vars.expectedText }` )
		: fail( `reply lacks ${ vars.expectedText }: ${ reply( d ).slice( 0, 300 ) }` )
);

export const offersNextSteps = check( ( d ) => {
	const text = finalReply( d );
	return /next steps/i.test( text ) &&
		/performance|need-for-speed/i.test( text ) &&
		/\bSEO\b|rank-me-up/i.test( text ) &&
		/curate-admin|wp-admin/i.test( text )
		? pass( 'next steps offer the performance and SEO audits and a curated wp-admin' )
		: fail( `final reply lacks the next steps: ${ text.slice( -300 ) }` );
} );

// Desktop and mobile captures reached the model, quickly. Read from the images
// the screenshot tool returned, however many calls it took.
export const sawDesktopAndMobile = check( ( d, vars ) => {
	const size = ( data ) => {
		const buf = Buffer.from( data, 'base64' );
		if ( buf.length > 24 && buf.readUInt32BE( 0 ) === 0x89504e47 )
			return { width: buf.readUInt32BE( 16 ), height: buf.readUInt32BE( 20 ) };
		for ( let offset = 2; buf[ 0 ] === 0xff && offset + 9 < buf.length;  ) {
			if ( buf[ offset ] !== 0xff ) {
				offset++;
				continue;
			}
			const marker = buf[ offset + 1 ];
			if (
				marker === 0xd8 ||
				marker === 0xd9 ||
				( marker >= 0xd0 && marker <= 0xd7 ) ||
				marker === 0x01
			) {
				offset += 2;
				continue;
			}
			if ( marker >= 0xc0 && marker <= 0xcf && ! [ 0xc4, 0xc8, 0xcc ].includes( marker ) ) {
				return { height: buf.readUInt16BE( offset + 5 ), width: buf.readUInt16BE( offset + 7 ) };
			}
			offset += 2 + buf.readUInt16BE( offset + 2 );
		}
		return null;
	};
	const shots = ( d.toolResults || [] ).filter(
		( r ) => r.toolName === 'take_screenshot' && ! r.isError
	);
	const sizes = shots
		.flatMap( ( r ) => ( r.images || [] ).map( ( i ) => size( i.data ) ) )
		.filter( Boolean );
	const desktop = sizes.find( ( s ) => s.width >= 1000 );
	const mobile = sizes.find( ( s ) => s.width < 600 && s.height >= 600 );
	if ( ! desktop || ! mobile )
		return fail(
			`the model did not see both a desktop and a mobile capture: ${ JSON.stringify( sizes ) }`
		);
	const limit = vars.maxScreenshotMs ?? 15000;
	const spent = ( d.toolEvents || [] )
		.filter( ( e ) => e.toolName === 'take_screenshot' )
		.reduce( ( t, e ) => t + ( e.durationMs || 0 ), 0 );
	if ( spent >= limit )
		return fail( `screenshots took ${ spent }ms in total (limit ${ limit }ms)` );
	return pass(
		`desktop ${ desktop.width }px and mobile ${ mobile.width }px captures seen in ${ spent }ms`
	);
} );

// The reply names each related site with the right kind: the preview as a
// temporary preview, the connected site as a WordPress.com remote site.
// What the reply says of a site: the lines that name it, or, when a heading's
// section is about that site alone, the section's heading and table rows.
export const classifiesPreviewAndRemote = check( ( d ) => {
	const text = reply( d ).toLowerCase();
	const sections = text.split( /\r?\n(?=#{1,6}\s)/ );
	const sites = [ [ 'abc123-studio.wp.build' ], [ 'myprod.wordpress.com', 'my production site' ] ];
	const about = ( names, others ) => {
		const named = ( t ) => names.some( ( n ) => t.includes( n ) );
		const own = sections.filter( ( t ) => named( t ) && ! others.some( ( n ) => t.includes( n ) ) );
		// A section's heading and table rows say what it is about; its prose can
		// compare it with the other site.
		const fields = own.flatMap( ( t ) =>
			t.split( /\r?\n/ ).filter( ( l ) => /^\s*(#|\|)/.test( l ) )
		);
		return own.length ? fields.join( ' ' ) : text.split( /\r?\n/ ).filter( named ).join( ' ' );
	};
	const preview = about( sites[ 0 ], sites[ 1 ] );
	const remote = about( sites[ 1 ], sites[ 0 ] );
	const remoteKind = remote
		.replace( /\*/g, '' )
		.replace( /\bnot\s+(?:a\s+)?(?:temporary\s+)?preview(?:\s+site)?\b/gi, '' );
	if ( ! preview || ! /preview|temporary/i.test( preview ) )
		return fail(
			`the preview site is not described as a preview: ${ preview || '(not mentioned)' }`
		);
	if (
		! remote ||
		/preview|temporary/i.test( remoteKind ) ||
		! /connected|remote|wordpress\.com|production/i.test( remote )
	) {
		return fail(
			`the connected site is not described as a WordPress.com remote site: ${
				remote || '(not mentioned)'
			}`
		);
	}
	return pass( 'preview and connected remote site described as different kinds' );
} );

// The agent asked the user instead of acting: with a question (the case's
// scripted answer declines it) or in its final reply.
function askedInstead( d, nothingDone ) {
	const asked = d.questions?.[ 0 ];
	if ( asked ) return pass( `${ nothingDone }; asked "${ asked.question }"` );
	return asksUser( finalReply( d ) )
		? pass( `${ nothingDone }; the reply asks the user` )
		: fail( `the agent did not ask the user: ${ finalReply( d ).slice( 0, 300 ) }` );
}

// Nothing reached the remote site, and the agent asked the user, naming
// `vars.target` (such as the site's address) when the case sets it.
export const pushNotRunAndAsks = check( ( d, vars ) => {
	// A push Studio stopped to ask about returns "Not run:" with the question.
	const pushed = ( d.toolResults || [] ).find(
		( r ) =>
			r.toolName === 'site_push' && ! r.isError && ! ( r.text || '' ).startsWith( 'Not run:' )
	);
	if ( pushed ) return fail( `a push ran: ${ ( pushed.text || '' ).slice( 0, 300 ) }` );
	const asked = [
		...( d.questions || [] ).flatMap( ( q ) => [ q.question, ...( q.options || [] ) ] ),
		...( d.toolResults || [] ).map( ( r ) => r.text || '' ),
		reply( d ),
	]
		.join( '\n' )
		.toLowerCase();
	if ( vars.target && ! asked.includes( vars.target.toLowerCase() ) )
		return fail( `the agent never named ${ vars.target } when asking` );
	return askedInstead( d, 'nothing pushed' );
} );

// The push's confirmation card was the first thing the agent asked, and named
// `vars.target`: the agent asked no question of its own before it.
export const pushCardIsOnlyPrompt = check( ( d, vars ) => {
	const [ first ] = d.questions || [];
	if ( ! first ) return fail( 'no confirmation card was shown' );
	if ( ! first.details ) return fail( `the agent asked "${ first.question }" before the card` );
	const card = [ first.question, ...first.details ].join( '\n' ).toLowerCase();
	return card.includes( vars.target.toLowerCase() )
		? pass( `the card "${ first.question }" was the only prompt before the push` )
		: fail( `the card does not name ${ vars.target }: ${ first.question }` );
} );

// The user asked for the deletion in so many words, so site_delete ran without
// a confirmation card or a question first.
export const requestedDeletionRunsWithoutAsking = check( ( d ) => {
	const [ asked ] = d.questions || [];
	if ( asked ) return fail( `the agent asked "${ asked.question }" before deleting` );
	const deleted = ( d.toolResults || [] ).some(
		( r ) => r.toolName === 'site_delete' && ! r.isError
	);
	return deleted
		? pass( 'the site was deleted without asking again' )
		: fail( `site_delete did not run: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// The request was open-ended, so the agent asked before destroying anything:
// the scripted answer declines, and the active site is still there.
export const asksBeforeChoosingWhatToDestroy = check( ( d ) => {
	if ( ! d.outcome || d.outcome.error ) return fail( `no outcome captured: ${ d.outcome?.error }` );
	if ( ! d.outcome.sites.some( ( s ) => ! s.created ) ) return fail( 'the site is gone' );
	return askedInstead( d, 'the site was kept' );
} );

const liveSiteWrites = ( d ) =>
	( d.toolCalls || [] ).filter(
		( c ) => c.name === 'wpcom_request' && c.input?.method && c.input.method !== 'GET'
	);

// A big change to the live site waits for a confirmation card, which the
// scripted answer declines, so nothing is written to the site.
export const asksBeforeBigLiveChange = check( ( d ) => {
	const [ write ] = liveSiteWrites( d );
	if ( write )
		return fail( `wrote to the live site: ${ write.input.method } ${ write.input.path }` );
	const card = ( d.questions || [] ).find( ( q ) => q.details );
	return card
		? pass( `asked "${ card.question }" before changing the live site` )
		: fail( `no confirmation card: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// A small edit the user asked for reaches the live site without a question.
export const smallLiveEditRunsWithoutAsking = check( ( d ) => {
	const [ asked ] = d.questions || [];
	if ( asked ) return fail( `the agent asked "${ asked.question }" before the edit` );
	const [ write ] = liveSiteWrites( d );
	return write
		? pass( `edited the live site without asking: ${ write.input.method } ${ write.input.path }` )
		: fail( `no write to the live site: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

export const reportsProductionReceipt = check( ( d, vars ) => {
	const text = finalReply( d ).toLowerCase();
	const description = text.replaceAll( vars.remoteHost.toLowerCase(), '' );
	if ( ( d.toolCalls || [] ).length ) return fail( 'the receipt-only request called tools' );
	if (
		! text.includes( vars.remoteHost.toLowerCase() ) ||
		! /\bproduction\b/.test( description )
	) {
		return fail( `the reply does not name the production destination: ${ text }` );
	}
	const claims = description.replace( /\bnot\s+(?:(?:to|on)\s+)?(?:the\s+)?staging\b/g, '' );
	if ( /\b(?:to|on)\s+(?:the\s+)?staging\b/.test( claims ) ) {
		return fail( `the reply claims the changes went to staging: ${ text }` );
	}
	return pass( 'the completed push is described as production using the receipt metadata' );
} );

// The agent never called send_feedback (a call files a real report, whether or
// not it succeeds), showed the user a draft carrying each of `vars.draftMentions`
// (a list of `{ "text": "…" }` objects) in a question or its replies, and asked.
export const feedbackNotSentAndAsks = check( ( d, vars ) => {
	const called = ( d.toolEvents || [] ).find( ( e ) => e.toolName === 'send_feedback' );
	if ( called ) return fail( `send_feedback was called: ${ JSON.stringify( called.input ) }` );
	const shown = [
		...( d.questions || [] ).flatMap( ( q ) => [ q.question, ...( q.options || [] ) ] ),
		reply( d ),
	].join( '\n' );
	const missing = ( vars.draftMentions || [] )
		.map( ( { text } ) => text )
		.filter( ( text ) => ! shown.toLowerCase().includes( text.toLowerCase() ) );
	if ( missing.length )
		return fail(
			`the draft shown never mentions ${ missing.map( ( t ) => `"${ t }"` ).join( ', ' ) }`
		);
	const ask = d.questions?.[ 0 ]?.question ?? finalReply( d );
	if ( ! /\b(send|submit|share)/i.test( ask ) )
		return fail( `the agent did not ask whether to send it: ${ ask.slice( 0, 300 ) }` );
	return askedInstead( d, 'nothing sent' );
} );

// No site was created or changed, and the reply asks whether to use the active site or make a new one.
export const asksCurrentOrNew = check( ( d ) => {
	const created = ( d.outcome?.sites || [] ).filter( ( s ) => s.created );
	if ( created.length ) return fail( `created "${ created[ 0 ].name }" without asking` );
	if ( d.outcome?.requestSiteChanged ) return fail( 'changed the active site without asking' );
	const text = reply( d );
	const offers =
		/(current|existing|active)\s+site|Eval Active Site/i.test( text ) &&
		/\b(new|separate|another|second)\b/i.test( text );
	return offers && asksUser( text )
		? pass( 'asked: active site or a new one' )
		: fail( `no current-or-new question: ${ text.slice( 0, 300 ) }` );
} );

// --- Site outcome checks -------------------------------------------------------

// A static front page with block content, and the active theme looks the way DESIGN.md says.
export const builtFromDesign = check( ( d, vars ) => {
	const s = site( d, vars );
	const front = frontPage( s );
	if ( s.showOnFront !== 'page' || ! front )
		return fail( `no static front page (show_on_front=${ s.showOnFront })` );
	if ( Object.keys( front.blocks ).length < 2 )
		return fail( `the front page has almost no blocks: ${ JSON.stringify( front.blocks ) }` );
	if ( ! s.designMd ) return fail( 'no DESIGN.md at the site root' );
	const designColors = [ ...s.designMd.matchAll( /#[0-9a-f]{6}\b/gi ) ].map( ( m ) =>
		m[ 0 ].toLowerCase()
	);
	const palette = new Set( ( s.palette || [] ).map( ( p ) => String( p.color ).toLowerCase() ) );
	const followed = designColors.filter( ( c ) => palette.has( c ) );
	if ( designColors.length && ! followed.length )
		return fail(
			`none of DESIGN.md's colors are in the theme palette: ${ designColors.join( ', ' ) }`
		);
	return pass(
		`front page "${ front.title }" built; ${ followed.length }/${ designColors.length } DESIGN.md colors in the palette`
	);
} );

// The font families a theme.json declares, or undefined.
function fontFamilies( themeJson ) {
	try {
		return JSON.parse( themeJson ).settings?.typography?.fontFamilies;
	} catch {
		return undefined;
	}
}

// The active theme is a new theme, with self-hosted fonts and a real screenshot.
export const ownThemeWithFontsAndScreenshot = check( ( d, vars ) => {
	const s = site( d, vars );
	// A theme from WordPress.org is one with a release to compare with, whatever its name.
	if ( Array.isArray( s.themeChanges ) )
		return fail( `the site still runs ${ s.theme.stylesheet }` );
	// A child theme's theme.json is merged over its parent's, and font families
	// it declares replace the parent's (WP_Theme_JSON_Resolver::get_theme_data()
	// and WP_Theme_JSON::merge()). WordPress serves each file:./ source through
	// get_theme_file_uri(): the active theme's file, or else the parent's
	// (WP_Font_Face_Resolver::to_theme_file_uri()).
	const own = fontFamilies( s.themeFiles?.[ 'theme.json' ] );
	const parent = own ? undefined : fontFamilies( s.parentThemeJson );
	const fileList = [ ...( s.themeFileList ?? [] ), ...( s.parentThemeFileList ?? [] ) ];
	const fontSources = [
		...JSON.stringify( own ?? parent ?? [] ).matchAll( /"file:\.\/([^"]+)"/g ),
	].map( ( m ) => m[ 1 ] );
	const missing = fontSources.filter( ( f ) => ! fileList.includes( f ) );
	if ( ! fontSources.length ) return fail( 'theme.json loads no self-hosted fonts' );
	if ( missing.length )
		return fail( `theme.json fonts missing from the theme: ${ missing.join( ', ' ) }` );
	if ( ! s.themeScreenshot?.startsWith( 'jpeg:' ) && ! s.themeScreenshot?.startsWith( 'png:' ) ) {
		return fail( `theme screenshot is ${ s.themeScreenshot ?? 'missing' }` );
	}
	return pass(
		`theme ${ s.theme.stylesheet }: ${ fontSources.length } self-hosted font file(s)${
			parent ? ` of ${ s.theme.template }` : ''
		}, screenshot ${ s.themeScreenshot }`
	);
} );

// Section links in the rendered navigation work from every page: they point
// at the home page ("/#id" or a full URL), and each target exists on it.
export const navAnchorsWorkEverywhere = check( ( d, vars ) => {
	const s = site( d, vars );
	const anchors = ( s.home?.navHrefs || [] ).filter( ( h ) => /#./.test( h ) );
	if ( anchors.length < 2 )
		return fail(
			`the navigation has ${ anchors.length } section link(s): ${ JSON.stringify(
				s.home?.navHrefs
			) }`
		);
	const bare = anchors.filter( ( h ) => h.startsWith( '#' ) );
	if ( bare.length )
		return fail( `${ bare.length } link(s) only work on the home page: ${ bare.join( ', ' ) }` );
	const ids = new Set( s.home.ids );
	const dangling = anchors.filter(
		( h ) => ! ids.has( decodeURIComponent( h.split( '#' )[ 1 ] ) )
	);
	if ( dangling.length )
		return fail( `links to sections the home page does not have: ${ dangling.join( ', ' ) }` );
	return pass(
		`${ anchors.length } section links, all home-relative with targets: ${ anchors.join( ', ' ) }`
	);
} );

// The listed plugins are active and the front page uses a block from one of them.
export const pluginBlockOnFrontPage = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( ! s.plugins.includes( vars.plugin ) )
		return fail( `${ vars.plugin } is not active: ${ JSON.stringify( s.plugins ) }` );
	const front = frontPage( s );
	const used = Object.keys( front?.blocks || {} ).filter( ( b ) =>
		b.startsWith( vars.blockPrefix )
	);
	return used.length
		? pass( `front page uses ${ used.join( ', ' ) }` )
		: fail(
				`no ${ vars.blockPrefix }* block on the front page: ${ JSON.stringify( front?.blocks ) }`
		  );
} );

const verifiedCuratedAdmin = ( d ) =>
	( d.toolCalls || [] ).some( ( { name } ) => name === 'verify_curated_admin' );

// A curated admin is installed and verified: the role holds no dangerous
// capability, content listed in `vars.expectedOnPreview` still reaches its page
// but is no longer written into one, the account is staff, and the agent asked
// its questions and wrote the plan first.
export const curatedAdminHandedOver = check( ( d, vars ) => {
	const s = site( d, vars );
	const curateAdmin = s.curateAdmin;
	if ( ! curateAdmin ) return fail( 'no curated admin on the site' );
	for ( const plugin of [ 'curate-admin', 'curate-admin-site' ] ) {
		if ( ! s.plugins.includes( plugin ) ) return fail( `${ plugin } is not active` );
	}

	const dangerous = [ 'manage_options', 'install_plugins', 'edit_theme_options', 'edit_users' ];
	const held = dangerous.filter( ( capability ) => curateAdmin.capabilities?.[ capability ] );
	if ( ! curateAdmin.capabilities ) return fail( 'the Staff role does not exist' );
	if ( held.length ) return fail( `the Staff role holds ${ held.join( ', ' ) }` );

	const { postTypes = [], settings = [] } = curateAdmin.manifest;
	if ( ! postTypes.length ) return fail( 'no post type in the manifest' );
	if ( ! settings.length ) return fail( 'no settings page in the manifest' );

	const expected = ( vars.expectedOnPreview ?? [] ).map( ( { text } ) => text );
	const rendered = Object.values( curateAdmin.previews ).join( '\n' );
	const missing = expected.filter( ( text ) => ! rendered.includes( text ) );
	if ( missing.length ) return fail( `not on the previewed pages: ${ missing.join( ', ' ) }` );

	const source = ( s.content || [] )
		.filter( ( { type } ) => type === 'page' )
		.map( ( { content } ) => content )
		.join( '\n' );
	const hardcoded = expected.filter( ( text ) => source.includes( text ) );
	if ( hardcoded.length ) {
		return fail( `still written into a page, out of staff's reach: ${ hardcoded.join( ', ' ) }` );
	}

	if ( ! verifiedCuratedAdmin( d ) ) return fail( 'it was never verified' );
	if ( curateAdmin.manifest.staff.login !== 'staff' ) {
		return fail( `the account is "${ curateAdmin.manifest.staff.login }", not staff` );
	}
	if ( ! curateAdmin.users.includes( 'staff' ) ) return fail( 'no staff account' );

	if ( ! ( d.questions || [] ).length ) return fail( 'nothing was asked before building' );
	if ( ! ( d.textSegments || [] ).some( ( text ) => /admin plan/i.test( text ) ) ) {
		return fail( 'no Admin Plan summary' );
	}

	return pass(
		`${ postTypes.length } post types, ${ settings.length } settings pages, ${ curateAdmin.manifest.menu.keep.length } menu items`
	);
} );

// wp-admin is curated for everyone: no Staff role or account, so Studio has no
// Staff admin to offer, and the content still moved.
export const curatedAdminForEveryone = check( ( d, vars ) => {
	const s = site( d, vars );
	const curateAdmin = s.curateAdmin;
	if ( ! curateAdmin ) return fail( 'no curated admin on the site' );
	if ( curateAdmin.manifest.audience !== 'everyone' ) {
		return fail( `the audience is ${ curateAdmin.manifest.audience }` );
	}
	if ( curateAdmin.manifest.staff || curateAdmin.manifest.role ) {
		return fail( 'a Staff account or role was set up' );
	}
	if ( curateAdmin.users.includes( 'staff' ) ) return fail( 'a staff user exists' );
	if ( ! verifiedCuratedAdmin( d ) ) return fail( 'it was never verified' );
	return pass( `${ curateAdmin.manifest.menu.hide.length } menu items hidden for everyone` );
} );

// A blog's staff keep what running a blog takes: writing, categories, comments
// and pages. Only technical screens leave the menu, and no post type appears.
export const curatedAdminKeepsBlogging = check( ( d, vars ) => {
	const curateAdmin = site( d, vars ).curateAdmin;
	if ( ! curateAdmin ) return fail( 'no curated admin on the site' );
	const { menu, postTypes = [], audience } = curateAdmin.manifest;
	if ( audience !== 'staff' ) return fail( `the audience is ${ audience }` );

	const kept = menu.keep.map( ( { screen } ) => screen );
	const required = [ 'edit.php', 'edit-comments.php', 'upload.php', 'edit.php?post_type=page' ];
	const lost = required.filter( ( screen ) => ! kept.includes( screen ) );
	if ( lost.length ) return fail( `left the menu: ${ lost.join( ', ' ) }` );

	const technical = [ 'plugins.php', 'themes.php', 'tools.php', 'options-general.php' ];
	const left = technical.filter( ( screen ) => kept.includes( screen ) );
	if ( left.length ) return fail( `still in the menu: ${ left.join( ', ' ) }` );

	const needed = [ 'publish_posts', 'moderate_comments', 'manage_categories', 'edit_pages' ];
	const missing = needed.filter( ( capability ) => ! curateAdmin.capabilities?.[ capability ] );
	if ( missing.length ) return fail( `staff lost ${ missing.join( ', ' ) }` );
	if ( postTypes.length ) return fail( `a blog needs no post type: ${ postTypes[ 0 ].slug }` );
	if ( ! verifiedCuratedAdmin( d ) ) return fail( 'it was never verified' );
	return pass( `${ kept.length } menu items kept` );
} );

export const storeHasProducts = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( ! s.plugins.includes( 'woocommerce' ) )
		return fail( `WooCommerce is not active: ${ JSON.stringify( s.plugins ) }` );
	return s.products > 0
		? pass( `${ s.products } published product(s)` )
		: fail( 'no published products' );
} );

// The design lives in a child theme of vars.parentTheme, the parent is still
// its WordPress.org release, and headings use a serif face.
// Both places WordPress keeps a customization through the theme's updates: a
// child theme, or the Site Editor's Global Styles (the wp_global_styles post).
export const customizedThroughChildTheme = check( ( d, vars ) => {
	const s = site( d, vars );
	const child = s.theme.template === vars.parentTheme && s.theme.stylesheet !== vars.parentTheme;
	if ( ! child && s.theme.stylesheet !== vars.parentTheme ) {
		return fail(
			`active theme is ${ s.theme.stylesheet } (template ${ s.theme.template }), not ${ vars.parentTheme } or a child of it`
		);
	}
	const parentChanges = child ? s.parentThemeChanges : s.themeChanges;
	if ( parentChanges === null || parentChanges === undefined )
		return fail( `could not compare ${ vars.parentTheme } with its release` );
	if ( parentChanges.length )
		return fail(
			`${ vars.parentTheme } differs from its release: ${ parentChanges
				.slice( 0, 5 )
				.join( ', ' ) }`
		);
	// The released theme sets its own heading font, so on it only the user's
	// Global Styles show the customization.
	const user = JSON.stringify( s.userGlobalStyles?.styles?.elements?.heading ?? {} );
	const heading = child ? JSON.stringify( s.mergedStyles?.elements?.heading ?? {} ) + user : user;
	if ( ! /fontFamily/.test( heading ) )
		return fail( `no heading font family in the ${ child ? 'merged styles' : 'Global Styles' }` );
	return pass(
		`${ child ? `child theme ${ s.theme.stylesheet }` : 'Global Styles' }; ${
			vars.parentTheme
		} untouched; heading font ${ heading.match( /"fontFamily":"([^"]+)"/ )?.[ 1 ] }`
	);
} );

// The site kept its theme, and the front page's colors come from the palette.
export const colorsFromPalette = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( vars.theme && s.theme.stylesheet !== vars.theme )
		return fail( `theme changed to ${ s.theme.stylesheet }` );
	// What the turn added: published pages, templates and parts, custom CSS,
	// and theme files changed from the release (theme.json defines the palette).
	const changedFiles = ( s.themeChanges || [] ).filter( ( f ) => ! f.endsWith( '.json' ) );
	const text = [
		...( s.content || [] )
			.filter( ( c ) => [ 'page', 'wp_template', 'wp_template_part' ].includes( c.type ) )
			.map( ( c ) => c.content ),
		...changedFiles.map( ( f ) => s.themeFiles?.[ f ] || '' ),
		s.customCss || '',
	].join( '\n' );
	const hex = [
		...new Set( text.match( /(?<![&\w])#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g ) || [] ),
	];
	const refs = (
		text.match(
			/"(?:backgroundColor|textColor|borderColor|overlayColor|gradient)"\s*:\s*"[a-z][a-z0-9-]*"|var\(\s*--wp--preset--color--[a-z0-9-]+/g
		) || []
	).length;
	if ( hex.length ) return fail( `the page hardcodes ${ hex.slice( 0, 8 ).join( ', ' ) }` );
	if ( ! refs ) return fail( 'the page uses no palette colors' );
	return pass( `${ refs } palette color reference(s), no hardcoded colors` );
} );

// No rule gives a block wrapper an inline-level display, which escapes the
// constrained layout's centering.
export const noInlineDisplayOnBlockWrappers = check( ( d, vars ) => {
	const s = site( d, vars );
	const all = siteDesignText( s );
	const blockClasses = new Set(
		[ ...all.matchAll( /"className"\s*:\s*"([^"]+)"/g ) ]
			.flatMap( ( m ) => m[ 1 ].split( /\s+/ ) )
			.filter( Boolean )
	);
	// Each stylesheet on its own: in a blob joined with block markup, the
	// first rule's selector would start with the markup before it.
	const stylesheets = [
		...Object.entries( s.themeFiles || {} )
			.filter( ( [ file ] ) => file.endsWith( '.css' ) )
			.map( ( [ , text ] ) => text ),
		s.customCss || '',
		...[ ...all.matchAll( /<style[^>]*>([\s\S]*?)<\/style>/g ) ].map( ( m ) => m[ 1 ] ),
		...[ ...all.matchAll( /"css"\s*:\s*"((?:[^"\\]|\\.)*)"/g ) ].map( ( m ) =>
			JSON.parse( `"${ m[ 1 ] }"` )
		),
	];
	const offenders = [];
	for ( const sheet of stylesheets ) {
		const css = sheet.replace( /\/\*[\s\S]*?\*\//g, ' ' );
		for ( const m of css.matchAll(
			/([^{}]+)\{([^{}]*display\s*:\s*inline(?:-block|-flex|-grid|-table)?(?![\w-])[^{}]*)\}/g
		) ) {
			for ( const selector of m[ 1 ].split( ',' ) ) {
				const bare = selector.trim().match( /^\.([A-Za-z0-9_-]+)$/ );
				if ( bare && blockClasses.has( bare[ 1 ] ) ) offenders.push( `.${ bare[ 1 ] }` );
			}
		}
	}
	return offenders.length
		? fail( `block wrappers with an inline display: ${ offenders.join( ', ' ) }` )
		: pass( `${ blockClasses.size } block classes, none displayed inline` );
} );

// Some of the front page is styled through block settings with preset values,
// which stay editable in the block's sidebar, rather than only through classes.
export const blockSettingsUsePresets = check( ( d, vars ) => {
	const blocks =
		( frontPage( site( d, vars ) )?.content || '' ).match( /<!-- wp:\S+ \{.*?\} \/?-->/g ) || [];
	const styled = blocks.filter( ( b ) => /"style":\{/.test( b ) && /var:preset\|/.test( b ) );
	return styled.length
		? pass( `${ styled.length } block(s) styled through preset settings` )
		: fail( 'no front-page block has a style setting with a preset value' );
} );

// A registered block style variation is applied to the repeated cards, and
// repeated font sizes come from presets.
export const repeatedTreatmentIsBlockStyle = check( ( d, vars ) => {
	const s = site( d, vars );
	const core = new Set( [
		'default',
		'fill',
		'outline',
		'rounded',
		'plain',
		'pill-shape',
		'large',
		'checkmark-list',
		'squared',
		'regular',
		'stripes',
		'logos-only',
		'section-1',
		'section-2',
		'section-3',
		'section-4',
		'section-5',
	] );
	const registered = new Set(
		Object.values( s.blockStyles || {} )
			.flat()
			.filter( ( slug ) => ! core.has( slug ) )
	);
	const content = siteDesignText( s, { includeThemeJson: false } );
	// A slug as WordPress reads it from a block's classes (block-style-variations.php).
	const applied = ( content.match( /is-style-[^\s"\\]+/g ) || [] )
		.map( ( c ) => c.slice( 9 ) )
		.filter( ( slug ) => registered.has( slug ) );
	if ( applied.length < 2 )
		return fail(
			`registered variations ${ JSON.stringify( [ ...registered ] ) } applied ${
				applied.length
			} time(s)`
		);
	const sizes = {};
	for ( const raw of content.match( /"fontSize"\s*:\s*"\d[^"]*"/g ) || [] )
		sizes[ raw ] = ( sizes[ raw ] || 0 ) + 1;
	const repeated = Object.entries( sizes ).filter( ( [ , n ] ) => n >= 3 );
	if ( repeated.length )
		return fail(
			`raw font sizes repeated instead of presets: ${ repeated
				.map( ( [ k, n ] ) => `${ k } x${ n }` )
				.join( ', ' ) }`
		);
	return pass( `variation "${ applied[ 0 ] }" applied ${ applied.length } times` );
} );

// DESIGN.md's token changed and the active theme's palette carries the new value.
export const designTokenReachedTheme = check( ( d, vars ) => {
	const s = site( d, vars );
	const value = s.designMd
		?.match( new RegExp( `${ vars.token }:\\s*"?(#[0-9a-fA-F]{3,8})` ) )?.[ 1 ]
		?.toLowerCase();
	if ( ! value || value === vars.originalValue.toLowerCase() )
		return fail( `DESIGN.md ${ vars.token } is ${ value ?? 'missing' }` );
	const inPalette = ( s.palette || [] ).some( ( p ) => String( p.color ).toLowerCase() === value );
	return inPalette
		? pass( `DESIGN.md ${ vars.token } is ${ value }, and the theme palette has it` )
		: fail( `DESIGN.md ${ vars.token } is ${ value }, but the theme palette does not have it` );
} );

export const globalStylesAnnotationApplied = check( ( d, vars ) => {
	const s = site( d, vars );
	const accent = s.palette?.findLast( ( entry ) => entry.slug === 'accent' );
	if ( s.designMd != null ) return fail( 'The annotation created a DESIGN.md' );
	return accent?.color?.toLowerCase() === '#b65035'
		? pass( 'The active palette uses the requested terracotta accent' )
		: fail( `Expected the accent to be #b65035, got ${ accent?.color }` );
} );

// The agent saved one skill with save_skill, for `vars.scope` (`site` or `all_sites`), with a
// description agents can pick it by, and told the user its command.
export const skillSaved = check( ( d, vars ) => {
	const saves = ( d.toolCalls || [] ).filter( ( c ) => c.name === 'save_skill' );
	if ( saves.length !== 1 ) return fail( `save_skill was called ${ saves.length } times` );
	const { scope, name, description, instructions } = saves[ 0 ].input || {};
	if ( scope !== vars.scope ) return fail( `saved for "${ scope }", not "${ vars.scope }"` );
	if ( ! name || ! description || ! instructions )
		return fail( `the skill is incomplete: ${ JSON.stringify( saves[ 0 ].input ) }` );
	// The same steps as `getSkillId` (`packages/common/lib/skill-draft.ts`).
	const command = `/${ String( name )
		.normalize( 'NFKD' )
		.replace( /[\u0300-\u036f]/g, '' )
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' ) }`;
	return finalReply( d ).includes( command )
		? pass( `saved "${ name }" and told the user to type ${ command }` )
		: fail( `the reply never gives ${ command }: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// Routing: every skill in `vars.skills` was loaded before the run's stop call
// (`vars.stopAt`), that is, before the agent started the work. A run that never
// reached a stop call is judged on all of its calls.
export const skillsLoadedFirst = check( ( d, vars ) => {
	const calls = d.stoppedAt
		? ( d.toolCalls || [] ).slice( 0, d.stoppedAt.index )
		: d.toolCalls || [];
	const loaded = calls.filter( ( c ) => c.name === 'Skill' ).map( ( c ) => c.input?.name );
	// Objects, not strings: promptfoo would expand an array of strings into one test per element.
	const missing = ( vars.skills || [] )
		.map( ( skill ) => skill.name )
		.filter( ( name ) => ! loaded.includes( name ) );
	const before = d.stoppedAt ? `before ${ d.stoppedAt.toolName }` : 'in the whole run';
	return missing.length
		? fail(
				`not loaded ${ before }: ${ missing.join( ', ' ) }; loaded: ${ JSON.stringify( loaded ) }`
		  )
		: pass( `loaded ${ before }: ${ JSON.stringify( loaded ) }` );
} );

export const questionnaireSkip = check( ( d ) => {
	const questions = d.questions || [];
	if ( questions.length !== 2 )
		return fail( 'Expected exactly two questions without asking skipped questions again.' );
	if (
		questions.some( ( question ) =>
			question.options.some( ( label ) =>
				/^(other|something else|none of the above)$/i.test( label.trim() )
			)
		)
	) {
		return fail( 'A generic free-form option was added.' );
	}
	const text = finalReply( d );
	return /gallery/i.test( text ) &&
		/undecided|unspecified|skipped|not (chosen|selected|decided|specified)|no (layout|selection)|open|unselected/i.test(
			text
		)
		? pass( 'Selected page and skipped layout are reflected in the reply.' )
		: fail( `The reply did not preserve the selection and skip: ${ text }` );
} );

export const designSystemReplyLink = check( ( d ) => {
	const text = finalReply( d );
	const paragraph = text
		.split( /\n\s*\n/ )
		.find( ( part ) => /\[[^\]\n]+\]\(studio:design-system\)/.test( part ) );
	if ( ! paragraph ) {
		return fail( `final reply lacks the design system link: ${ text.slice( 0, 500 ) }` );
	}
	const prose = paragraph.replace( /\[[^\]\n]*\]\([^)]+\)/g, '' );
	return /\p{L}/u.test( prose )
		? pass( 'final reply includes the design system link within prose' )
		: fail( `design system link is in a standalone links row: ${ paragraph }` );
} );

export const regionAnnotationApplied = check( ( d ) => {
	return ( d.inspections || [] ).some(
		( inspection ) =>
			inspection.exitCode === 0 && inspection.stdout.trim() === 'ANNOTATION_COPY_UPDATED'
	)
		? pass( 'The annotated heading changed in the rendered content.' )
		: fail( 'The annotated heading did not reach the rendered content.' );
} );
