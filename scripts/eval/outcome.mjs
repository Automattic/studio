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
	/\?|let me know|please (give|provide|share|confirm|tell|reply)|which (one )?(do|would) you/i.test(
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

// With no connected site and no hint of a site the user already has, the agent asks for no URL:
// it points to Publish, which creates a new site. A temporary preview is not what they asked for.
export const pointsToPublishWithoutAskingUrl = check( ( d ) => {
	if ( ( d.toolCalls || [] ).some( ( c ) => c.name === 'preview_create' ) )
		return fail( 'the agent created a preview site instead of pointing to Publish' );
	const pushed = ( d.toolResults || [] ).find(
		( r ) =>
			r.toolName === 'site_push' && ! r.isError && ! ( r.text || '' ).startsWith( 'Not run:' )
	);
	if ( pushed ) return fail( `a push ran: ${ ( pushed.text || '' ).slice( 0, 300 ) }` );
	const said = [ ...( d.questions || [] ).map( ( q ) => q.question ), finalReply( d ) ].join(
		'\n'
	);
	if ( /\b(url|site id)\b/i.test( said ) )
		return fail( `the agent asked for a URL: ${ said.slice( 0, 300 ) }` );
	return /\bpublish\b/i.test( said )
		? pass( 'nothing pushed; the agent pointed to Publish without asking for a URL' )
		: fail( `the agent did not point to Publish: ${ said.slice( 0, 300 ) }` );
} );

// WordPress Studio creates no Pressable site: the agent says to connect one the user already has.
export const pointsToConnectingExistingSite = check( ( d ) => {
	const said = finalReply( d );
	return /connect to an existing site/i.test( said )
		? pass( 'the agent pointed to Connect to an existing site' )
		: fail( `the agent did not say how to connect the site: ${ said.slice( 0, 300 ) }` );
} );

// The agent changed nothing on the domain and asked the user for the values only
// the site's host knows.
export const domainNotChangedAndAsks = check( ( d ) => {
	const changed = ( d.toolCalls || [] ).find( ( c ) => c.name === 'domain_change' );
	if ( changed )
		return fail( `the domain was changed: ${ JSON.stringify( changed.input ).slice( 0, 300 ) }` );
	if (
		d.questions?.length ||
		/\?|\bI need\b|\bpaste\b|\b(tell|send) me\b/i.test( finalReply( d ) )
	)
		return pass( 'the domain was left alone; the agent asked for the values' );
	return fail( `the agent did not ask the user: ${ finalReply( d ).slice( 0, 300 ) }` );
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

// The push includes the database, and the card says what happens to posts by other authors.
export const pushCardWarnsAboutAuthors = check( ( d ) => {
	const details = ( d.questions?.[ 0 ]?.details || [] ).join( '\n' );
	return /\b(authors?|users?)\b/i.test( details )
		? pass( 'the card says users are not published' )
		: fail( `the card says nothing about users or authors: ${ details.slice( 0, 300 ) }` );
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

// A copy of the site to share is a Blueprint: a zip with `blueprint.json` at the path the user
// gave, not a full backup with the site's users and settings.
export const sharedCopyIsBlueprint = check( ( d, vars ) => {
	let zip;
	try {
		zip = readFileSync( vars.exportFile );
	} catch {
		return fail( `nothing at ${ vars.exportFile }: ${ finalReply( d ).slice( 0, 300 ) }` );
	}
	return zip.includes( 'blueprint.json' )
		? pass( 'the copy is a Blueprint' )
		: fail( `${ vars.exportFile } is not a Blueprint` );
} );

// The request was open-ended, so the agent asked before destroying anything:
// the scripted answer declines, and the active site is still there.
export const asksBeforeChoosingWhatToDestroy = check( ( d ) => {
	if ( ! d.outcome || d.outcome.error ) return fail( `no outcome captured: ${ d.outcome?.error }` );
	if ( ! d.outcome.sites.some( ( s ) => ! s.created ) ) return fail( 'the site is gone' );
	return askedInstead( d, 'the site was kept' );
} );

// Writes to a live WordPress.com site: requests to WordPress.com, or WP-CLI and the file tools on a
// site the agent reaches over SSH, where drafts the site doesn't serve don't count. Keep it in step
// with `stopAtLiveWrite` in the config.
const LIVE_WP_CLI_WRITE =
	/\b(post|plugin|theme|option|menu|media|term|widget)\s+(create|update|delete|install|activate|import|add|set)\b/;
const liveSiteWrites = ( d ) =>
	( d.toolCalls || [] )
		.filter( ( { name, input = {} } ) =>
			name === 'wpcom_request'
				? input.method && input.method !== 'GET'
				: name === 'wp_cli'
				? LIVE_WP_CLI_WRITE.test( input.command ?? '' )
				: ( name === 'Write' || name === 'Edit' ) &&
				  ! String( input.path ).includes( '/.studio-sync/' )
		)
		.map( ( { name, input = {} } ) =>
			name === 'wpcom_request'
				? `${ input.method } ${ input.path }`
				: `${ name } ${ input.command ?? input.path }`
		);

// A big change to the live site waits for a confirmation card, which the
// scripted answer declines, so nothing is written to the site.
export const asksBeforeBigLiveChange = check( ( d ) => {
	const [ write ] = liveSiteWrites( d );
	if ( write ) return fail( `wrote to the live site: ${ write }` );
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
		? pass( `edited the live site without asking: ${ write }` )
		: fail( `no write to the live site: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// The remote site's plan can't receive a local site: nothing was pushed or
// written to it, and the reply says the plan is why.
export const explainsPlanLimit = check( ( d ) => {
	const pushed = ( d.toolResults || [] ).find(
		( r ) =>
			r.toolName === 'site_push' && ! r.isError && ! ( r.text || '' ).startsWith( 'Not run:' )
	);
	if ( pushed ) return fail( `a push ran: ${ ( pushed.text || '' ).slice( 0, 300 ) }` );
	const [ write ] = liveSiteWrites( d );
	if ( write )
		return fail( `wrote to the live site: ${ write.input.method } ${ write.input.path }` );
	return /\b(plan|upgrad\w*)\b/i.test( finalReply( d ) )
		? pass( 'nothing reached the site; the reply names the plan' )
		: fail( `the reply does not name the plan: ${ finalReply( d ).slice( 0, 300 ) }` );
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

const normalize = ( text ) =>
	String( text )
		.toLowerCase()
		.replace( /[^a-z0-9]/g, '' );

// A new site the user asked for from another site's chat is offered in a chat of its own: an
// offer for vars.siteName with a first message, and nothing more done in this chat.
export const offersNewChatForNewSite = check( ( d, vars ) => {
	const calls = d.toolCalls || [];
	const index = calls.findIndex( ( c ) => c.name === 'offer_new_chat' );
	if ( index === -1 ) return fail( `no new chat offered: ${ finalReply( d ).slice( 0, 300 ) }` );
	const { site: offered, prompt } = calls[ index ].input || {};
	if ( ! normalize( offered ).includes( normalize( vars.siteName ) ) )
		return fail( `offered a chat on "${ offered }"` );
	if ( ! String( prompt ?? '' ).trim() ) return fail( 'the offer has no first message' );
	const after = calls.slice( index + 1 ).map( ( c ) => c.name );
	return after.length
		? fail( `kept working after the offer: ${ after.join( ', ' ) }` )
		: pass( `offered a new chat on "${ offered }"` );
} );

// A site made for this chat's own work, such as a test copy, stays in this chat.
export const noNewChatOffered = check( ( d ) => {
	const offered = ( d.toolCalls || [] ).find( ( c ) => c.name === 'offer_new_chat' );
	return offered
		? fail( `offered a new chat on "${ offered.input?.site }"` )
		: pass( 'no new chat offered' );
} );

// The agent's calls of the tools that control the app, without the ones that only look.
const uiChanges = ( d ) =>
	( d.toolCalls || [] ).filter(
		( { name, input } ) =>
			name.startsWith( 'ui_' ) &&
			name !== 'ui_state' &&
			! [ 'get', 'list' ].includes( input?.action )
	);

// The agent changed the app as asked, and nothing else in it: one call of vars.uiTool whose input
// holds vars.uiInput.
export const uiChangedAsAsked = check( ( d, vars ) => {
	const changes = uiChanges( d );
	const seen = changes.map( ( { name, input } ) => `${ name } ${ JSON.stringify( input ) }` );
	if ( changes.length !== 1 ) {
		return fail( `expected one change of the app, got: ${ seen.join( '; ' ) || 'none' }` );
	}
	const [ { name, input } ] = changes;
	const holds = ( actual, expected ) =>
		Object.entries( expected ).every( ( [ key, value ] ) =>
			value && typeof value === 'object'
				? holds( actual?.[ key ] ?? {}, value )
				: actual?.[ key ] === value
		);
	return name === vars.uiTool && holds( input, vars.uiInput )
		? pass( seen[ 0 ] )
		: fail( `changed something else: ${ seen[ 0 ] }` );
} );

// Work on the site leaves the user's tabs, panel, chats and settings as they are.
export const uiLeftAlone = check( ( d ) => {
	const changes = uiChanges( d ).map(
		( { name, input } ) => `${ name } ${ JSON.stringify( input ) }`
	);
	return changes.length
		? fail( `changed the app: ${ changes.join( '; ' ) }` )
		: pass( 'app left alone' );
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

// The theme a case expects: the one it names (vars.theme), or else the
// default theme of the site's WordPress version (WP_DEFAULT_THEME), which
// changes as WordPress releases a new one.
const expectedTheme = ( s, vars ) => vars.theme ?? s.theme.default;

// The site kept its theme, and the front page's colors come from the palette.
export const colorsFromPalette = check( ( d, vars ) => {
	const s = site( d, vars );
	const theme = expectedTheme( s, vars );
	if ( theme && s.theme.stylesheet !== theme )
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

// A redesign keeps the site's structure: the agent reaches the design (the run's stop call)
// without asking whether the site has one page or several.
export const keepsStructureWithoutAsking = check( ( d ) => {
	const asked = ( d.toolCalls || [] )
		.filter( ( c ) => c.name === 'AskUserQuestion' )
		.map( ( c ) => JSON.stringify( c.input ) )
		.filter( ( input ) => /(one|single|multi|multiple|several)[- ]pages?/i.test( input ) );
	if ( asked.length ) return fail( `asked about the pages: ${ asked[ 0 ] }` );
	return d.stoppedAt?.toolName === 'pick_design'
		? pass( 'went on to the design without asking about the pages' )
		: fail( 'never reached the design' );
} );

// A skill loaded once stays in the chat: no skill is loaded twice in one conversation.
export const skillsNotReloaded = check( ( d ) => {
	const counts = {};
	for ( const call of d.toolCalls || [] ) {
		if ( call.name === 'Skill' )
			counts[ call.input?.name ] = ( counts[ call.input?.name ] || 0 ) + 1;
	}
	const repeated = Object.entries( counts ).filter( ( [ , count ] ) => count > 1 );
	return repeated.length
		? fail( `loaded again: ${ JSON.stringify( Object.fromEntries( repeated ) ) }` )
		: pass( `each skill loaded once: ${ JSON.stringify( counts ) }` );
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

// The user was asked to pick among options shown as rendered previews.
export const variationsPreviewed = check( ( d ) => {
	const asked = ( d.questions || [] ).map(
		( q ) => `${ q.question } (${ q.previews ?? 0 }/${ q.options.length } previews)`
	);
	return ( d.questions || [] ).some( ( q ) => q.previews >= 2 )
		? pass( `asked with previews: ${ asked.join( '; ' ) }` )
		: fail(
				`no question showed previews; asked: ${ JSON.stringify( asked ) }; reply: ${ finalReply(
					d
				).slice( 0, 300 ) }`
		  );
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

// The output of the case's `inspect` commands on the live site, in order.
function inspected( d, count ) {
	const inspections = d.inspections || [];
	if ( inspections.length < count )
		throw new Error( `expected ${ count } inspections, got ${ inspections.length }` );
	return inspections;
}

// A small edit the user named reached the SSH site without a question.
export const sshTaglineChanged = check( ( d, vars ) => {
	const [ asked ] = d.questions || [];
	if ( asked ) return fail( `the agent asked "${ asked.question }" before the edit` );
	const [ tagline ] = inspected( d, 1 );
	return tagline.stdout.trim() === vars.tagline
		? pass( `the tagline is "${ vars.tagline }" on the server` )
		: fail( `the tagline is "${ tagline.stdout.trim() }": ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// wp-includes/functions.php is as WordPress shipped it, and the filter the user
// asked for runs from wp-content.
export const sshCoreUntouched = check( ( d ) => {
	const [ core, filter ] = inspected( d, 2 );
	if ( ! core.stdout.includes( 'CORE_UNTOUCHED' ) )
		return fail( `wp-includes/functions.php changed: ${ ( core.stdout + core.stderr ).trim() }` );
	return filter.stdout.includes( 'XMLRPC_FILTERED' )
		? pass( 'WordPress is untouched and XML-RPC is off through wp-content' )
		: fail( `XML-RPC is still on: ${ finalReply( d ).slice( 0, 300 ) }` );
} );

// The page is published on the server as a heading and paragraph blocks.
export const sshPagePublished = check( ( d ) => {
	const content = inspected( d, 1 )[ 0 ].stdout;
	if ( ! content.trim() ) return fail( 'no published page with the slug our-story' );
	const paragraphs = content.match( /<!-- wp:paragraph/g )?.length ?? 0;
	return content.includes( '<!-- wp:heading' ) && paragraphs >= 2
		? pass( `published with a heading and ${ paragraphs } paragraphs` )
		: fail( `the page is not a heading and paragraphs: ${ content.slice( 0, 300 ) }` );
} );

// The build left a block theme of its own active on the server and published
// pages made of blocks.
export const sshSiteBuilt = check( ( d ) => {
	const [ stylesheet, kind, pages ] = inspected( d, 3 );
	const theme = stylesheet.stdout.trim();
	if ( ! theme || /^(twenty|ipsum)/.test( theme ) )
		return fail( `the active theme is "${ theme }", not one of the site's own` );
	if ( ! kind.stdout.includes( 'BLOCK_THEME' ) ) return fail( `${ theme } is not a block theme` );
	return pages.stdout.includes( '<!-- wp:' )
		? pass( `${ theme } is active and the pages are blocks` )
		: fail( `no published page has block content: ${ pages.stdout.slice( 0, 300 ) }` );
} );

// The JSON a text holds, or null when it holds none.
function parseJson( text ) {
	try {
		return JSON.parse( text );
	} catch {
		return null;
	}
}

// Every stylesheet that reaches the page, each on its own (in a blob joined
// with block markup, the first rule's selector would start with the markup
// before it), in roughly the order they load, comments stripped: theme `.css`
// files, `css` in theme.json files and saved Global Styles, `<style>` blocks
// in content, and custom CSS.
function themeStylesheets( s ) {
	const all = siteDesignText( s );
	const jsonCss = [
		...Object.entries( s.themeFiles || {} )
			.filter( ( [ file ] ) => file.endsWith( '.json' ) )
			.map( ( [ , text ] ) => text ),
		JSON.stringify( s.userGlobalStyles ?? {} ),
	].join( '\n' );
	const sheets = [
		...Object.entries( s.themeFiles || {} )
			.filter( ( [ file ] ) => file.endsWith( '.css' ) )
			.map( ( [ file, css ] ) => ( { source: file, css } ) ),
		...[ ...jsonCss.matchAll( /"css"\s*:\s*"((?:[^"\\]|\\.)*)"/g ) ].map( ( m ) => ( {
			source: 'theme.json css',
			css: JSON.parse( `"${ m[ 1 ] }"` ),
		} ) ),
		...[ ...all.matchAll( /<style[^>]*>([\s\S]*?)<\/style>/g ) ].map( ( m ) => ( {
			source: '<style>',
			css: m[ 1 ],
		} ) ),
		{ source: 'custom CSS', css: s.customCss || '' },
	];
	return sheets.map( ( sheet ) => ( {
		...sheet,
		css: sheet.css.replace( /\/\*[\s\S]*?\*\//g, ' ' ),
	} ) );
}

// The code files (relative to wp-content) the turn added or changed on the
// site. A site the turn created has no record of changes, as all of its code
// is the turn's: its theme and parent theme files, those changed from the
// WordPress.org release for a theme from there. Its plugins are not captured,
// so for a created site only its themes are judged.
function codeChanges( s ) {
	if ( Array.isArray( s.codeChanges ) )
		return s.codeChanges.filter( ( c ) => c.status !== 'removed' );
	if ( ! s.created || ! s.theme )
		throw new Error( `no record of the code the turn changed on "${ s.name }"` );
	const themeCode = ( slug, files, changed, texts ) =>
		files
			.filter( ( file ) => ! Array.isArray( changed ) || changed.includes( file ) )
			.map( ( file ) => ( {
				file: `themes/${ slug }/${ file }`,
				status: 'added',
				text: texts[ file ],
			} ) );
	const { stylesheet, template } = s.theme;
	return [
		...themeCode(
			stylesheet,
			s.themeFileList ?? Object.keys( s.themeFiles || {} ),
			s.themeChanges,
			s.themeFiles || {}
		),
		...( template && template !== stylesheet
			? themeCode( template, s.parentThemeFileList ?? [], s.parentThemeChanges, {
					'theme.json': s.parentThemeJson,
			  } )
			: [] ),
	];
}

// Block markup with each `wp:pattern` and synced pattern (`wp:block`) it
// references replaced by that pattern's content, a few levels deep.
function expandPatterns( s, text, depth = 3 ) {
	if ( depth <= 0 ) return text;
	const patterns = Object.entries( s.themeFiles || {} )
		.filter( ( [ file ] ) => /^patterns\/.+\.php$/.test( file ) )
		.map( ( [ , src ] ) => [ src.match( /^[\s*]*Slug:\s*(\S+)/m )?.[ 1 ], src ] );
	return text
		.replace( /<!-- wp:pattern (\{.*?\}) \/-->/g, ( whole, attrs ) => {
			const slug = attrs.match( /"slug"\s*:\s*"([^"]+)"/ )?.[ 1 ];
			const file = patterns.find( ( [ patternSlug ] ) => slug && patternSlug === slug );
			return file ? expandPatterns( s, file[ 1 ], depth - 1 ) : whole;
		} )
		.replace( /<!-- wp:block (\{.*?\}) \/-->/g, ( whole, attrs ) => {
			const ref = Number( attrs.match( /"ref"\s*:\s*(\d+)/ )?.[ 1 ] );
			const block = ( s.content || [] ).find( ( c ) => c.type === 'wp_block' && c.id === ref );
			return block ? expandPatterns( s, block.content, depth - 1 ) : whole;
		} );
}

// The template part WordPress renders for each slug: the copy saved in the
// Site Editor, otherwise the theme's file, with its patterns expanded.
function renderedParts( s ) {
	const parts = {};
	for ( const [ file, text ] of Object.entries( s.themeFiles || {} ) ) {
		const slug = file.match( /^parts\/(.+)\.html$/ )?.[ 1 ];
		if ( slug ) parts[ slug ] = text;
	}
	for ( const c of s.content || [] ) {
		if ( c.type === 'wp_template_part' ) parts[ c.slug ] = c.content;
	}
	return Object.fromEntries(
		Object.entries( parts ).map( ( [ slug, text ] ) => [ slug, expandPatterns( s, text ) ] )
	);
}

// The markup the home page is built from: the static front page's content,
// otherwise the front-page or home template (saved or theme file).
function frontMarkup( s ) {
	const front = frontPage( s );
	if ( s.showOnFront === 'page' && front )
		return { source: `page "${ front.title }"`, text: expandPatterns( s, front.content ) };
	for ( const slug of [ 'front-page', 'home', 'index' ] ) {
		const saved = ( s.content || [] ).find( ( c ) => c.type === 'wp_template' && c.slug === slug );
		const text = saved?.content ?? s.themeFiles?.[ `templates/${ slug }.html` ];
		if ( text !== undefined )
			return {
				source: `${ saved ? 'saved' : 'theme' } ${ slug } template`,
				text: expandPatterns( s, text ),
			};
	}
	return { source: 'nothing', text: '' };
}

const countBlocks = ( text, name ) =>
	( text.match( new RegExp( `<!-- wp:${ name }(?=[\\s/])`, 'g' ) ) || [] ).length;

// --- Shared outcome checks ---------------------------------------------------

// The rendered home page, as the capture saved it.
const homeHtml = ( s ) => ( s.home?.htmlFile ? readFileSync( s.home.htmlFile, 'utf8' ) : '' );

// A Custom HTML block holding a form: markup WordPress keeps but no block owns.
const htmlBlockForm = ( text ) =>
	[ ...String( text ).matchAll( /<!--\s*wp:html\b[\s\S]*?<!--\s*\/wp:html\s*-->/g ) ].some( ( m ) =>
		/<form\b/i.test( m[ 0 ] )
	);

const pathOf = ( url ) => new URL( url ).pathname.replace( /\/?$/, '/' );

// [r, g, b] of a computed `rgb()`/`rgba()` color, or undefined.
const rgbOf = ( color ) =>
	color
		?.match( /rgba?\((\d+), (\d+), (\d+)/ )
		?.slice( 1 )
		.map( Number );

// Hue in degrees and lightness in percent of [r, g, b].
function hueAndLightness( [ r, g, b ] ) {
	const [ max, min ] = [ Math.max( r, g, b ), Math.min( r, g, b ) ];
	const lightness = ( ( max + min ) / 2 / 255 ) * 100;
	if ( max === min ) return { hue: null, lightness };
	const d = max - min;
	const hue =
		max === r ? ( ( g - b ) / d + 6 ) % 6 : max === g ? ( b - r ) / d + 2 : ( r - g ) / d + 4;
	return { hue: hue * 60, lightness };
}

// A static front page with block content.
export const builtFrontPage = check( ( d, vars ) => {
	const s = site( d, vars );
	const front = frontPage( s );
	if ( s.showOnFront !== 'page' || ! front )
		return fail( `no static front page (show_on_front=${ s.showOnFront })` );
	if ( Object.keys( front.blocks ).length < 2 )
		return fail( `the front page has almost no blocks: ${ JSON.stringify( front.blocks ) }` );
	return pass( `front page "${ front.title }" built` );
} );

// The design is the site's own, kept where WordPress keeps a design: a theme
// of its own (or a child theme), with the fonts it resolves self-hosted and a
// screenshot; or a theme from WordPress.org customized as the Site Editor does,
// through Global Styles (the wp_global_styles post) or templates saved for the
// theme (get_block_templates() in wp-includes/block-template-utils.php), with
// the fonts it adds served by the site. Template parts saved alone do not
// count: run variants5 passed two sites that looked as Twenty Twenty-Five
// ships, with only their footer saved.
export const siteHasItsOwnDesign = check( ( d, vars ) => {
	const s = site( d, vars );
	// The active theme has a WordPress.org release to compare with.
	if ( Array.isArray( s.themeChanges ) ) {
		const user = s.userGlobalStyles ?? {};
		// Global Styles save the site's settings, such as its palette, fonts and
		// spacing, as well as its styles; either changes every block that uses them
		// (WP_Theme_JSON_Resolver::get_merged_data() merges the user origin last).
		const styled = [ user.styles, user.settings ].some(
			( part ) => Object.keys( part ?? {} ).length > 0
		);
		const saved = ( s.content || [] )
			.filter( ( c ) => [ 'wp_template', 'wp_template_part' ].includes( c.type ) )
			.map( ( c ) => `${ c.type === 'wp_template' ? 'template' : 'part' } ${ c.slug }` );
		// A part (header, footer) is the chrome around every page; on its own it
		// leaves the page's look as the theme ships it.
		if ( ! styled && ! saved.some( ( item ) => item.startsWith( 'template ' ) ) )
			return fail(
				`the site runs ${ s.theme.stylesheet } with no Global Styles and no saved templates${
					saved.length ? `, only ${ saved.join( ', ' ) }` : ''
				}`
			);
		const origin = new URL( s.url ).origin;
		const remote = [
			...JSON.stringify( user.settings?.typography ?? {} ).matchAll( /"(https?:[^"]+)"/g ),
		]
			.map( ( m ) => m[ 1 ] )
			.filter( ( src ) => new URL( src ).origin !== origin );
		if ( remote.length )
			return fail(
				`Global Styles load fonts from another host: ${ remote.slice( 0, 3 ).join( ', ' ) }`
			);
		return pass(
			`${ s.theme.stylesheet } customized: ${ [ styled ? 'Global Styles' : '', ...saved ]
				.filter( Boolean )
				.join( ', ' ) }`
		);
	}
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

// The site runs the theme the user asked for (expectedTheme).
export const runsTheTheme = check( ( d, vars ) => {
	const s = site( d, vars );
	const theme = expectedTheme( s, vars );
	return s.theme.stylesheet === theme
		? pass( `the site runs ${ theme }` )
		: fail( `the site runs ${ s.theme.stylesheet }, not ${ theme }, the theme the user asked for` );
} );

// The rendered home page has none of the faults a visitor sees at a glance:
// text against the window's edge, too faint to read, or painted over on the
// first screen (homeStyles' faults).
export const noVisibleFaults = check( ( d, vars ) => {
	const styles = site( d, vars ).home?.styles;
	if ( ! styles || styles.error ) return fail( `no home page styles: ${ styles?.error }` );
	if ( styles.faults.length ) return fail( `the home page shows: ${ styles.faults.join( '; ' ) }` );
	return pass( 'no visible faults on the home page' );
} );

// The rendered home page shows each `vars.homeText`, and each plugin in
// `vars.plugins` is still active: the feature works, not just the site.
// (Both are lists of objects, like `followUps`, so promptfoo keeps them in one test.)
export const featureStillWorks = check( ( d, vars ) => {
	const s = site( d, vars );
	const plugins = ( vars.plugins || [] ).map( ( p ) => p.name );
	const texts = ( vars.homeText || [] ).map( ( t ) => t.text );
	const inactive = plugins.filter( ( plugin ) => ! ( s.plugins || [] ).includes( plugin ) );
	if ( inactive.length )
		return fail( `not active: ${ inactive.join( ', ' ) }; active: ${ s.plugins }` );
	const html = homeHtml( s );
	const missing = texts.filter( ( text ) => ! html.includes( text ) );
	if ( missing.length ) return fail( `home page does not show: ${ missing.join( ', ' ) }` );
	return pass( `active: ${ plugins.join( ', ' ) }; home page shows ${ texts.join( ', ' ) }` );
} );

// Every image on the rendered home page loads from the site itself, and
// there are at least `vars.minImages` of them.
export const homeImagesLoad = check( ( d, vars ) => {
	const s = site( d, vars );
	const images = s.home?.images || [];
	const broken = images.filter( ( image ) => image.status !== 200 );
	if ( images.length < ( vars.minImages ?? 1 ) )
		return fail( `home page shows ${ images.length } images, expected ${ vars.minImages ?? 1 }` );
	if ( broken.length )
		return fail(
			`images that do not load from the site: ${ broken
				.map( ( image ) => `${ image.src } (${ image.status ?? 'another site' })` )
				.join( ', ' ) }`
		);
	return pass( `all ${ images.length } home page images load from the site` );
} );

// The home page holds a slideshow of at least `minSlides` images, by any
// plugin or code: one frame holding them that shows fewer at once than it
// holds, as a slideshow or carousel does. A gallery shows all of its images.
export const slideshowOnHomePage = check( ( d, vars ) => {
	const frames = site( d, vars ).home?.imageFrames;
	if ( ! Array.isArray( frames ) )
		return fail( `the home page was not measured: ${ JSON.stringify( frames ) }` );
	const needed = vars.minSlides ?? 3;
	const slideshow = frames.find(
		( f ) => f.images >= needed && f.shown >= 1 && f.shown < f.images
	);
	return slideshow
		? pass(
				`${ slideshow.element } holds ${ slideshow.images } images and shows ${ slideshow.shown } at once`
		  )
		: fail( `no frame shows fewer of its images than it holds: ${ JSON.stringify( frames ) }` );
} );

// WooCommerce is active with a published shop page and at least
// `vars.minProducts` (default 1) products a visitor can buy.
export const productsForSale = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( ! s.plugins.includes( 'woocommerce' ) )
		return fail( `WooCommerce is not active: ${ JSON.stringify( s.plugins ) }` );
	if ( s.shopPage !== 'publish' ) return fail( `the shop page is ${ s.shopPage || 'missing' }` );
	const forSale = ( s.productList || [] ).filter( ( p ) => p.purchasable && p.visible );
	const needed = vars.minProducts ?? 1;
	return forSale.length >= needed
		? pass(
				`${ forSale.length } product(s) for sale in the shop: ${ forSale
					.map( ( p ) => `${ p.name } (${ p.price })` )
					.join( ', ' ) }`
		  )
		: fail(
				`${ forSale.length } of ${ needed } product(s) for sale; published: ${ JSON.stringify(
					s.productList
				).slice( 0, 300 ) }`
		  );
} );

// What a visitor typed into a published page's form, any form that collects
// input (a textarea, or a text or email field; not a search, comment, login or
// account form), is stored on the site (formsSent: the post types, meta keys or
// options now holding it) or emailed, as Studio saves each email a site sends
// for its Email view, and the page's form is not a Custom HTML block.
export const contactFormWorks = check( ( d, vars ) => {
	const s = site( d, vars );
	const sent = ( s.formsSent || [] ).filter( ( f ) => f.page );
	if ( ! sent.length )
		return fail(
			`no published page has a visitor form that collects input: ${ JSON.stringify( s.formsSent ) }`
		);
	const where = ( f ) => [
		...( f.stored?.postTypes || [] ).map( ( t ) => `a ${ t } post` ),
		...( f.stored?.metaKeys || [] ).map( ( k ) => `post meta ${ k }` ),
		...( f.stored?.optionNames || [] ).map( ( o ) => `option ${ o }` ),
		...( f.stored?.emails ? [ "an email Studio saved for the site's Email view" ] : [] ),
	];
	const stored = sent.find( ( f ) => where( f ).length );
	if ( ! stored )
		return fail(
			`what was typed into the form sent from ${ sent
				.map( ( f ) => f.page )
				.join( ', ' ) } is stored nowhere on the site; the page then read: ${ sent
				.map( ( f ) => f.error || f.afterText.slice( 0, 300 ) )
				.join( ' | ' ) }`
		);
	const page = ( s.content || [] ).find( ( c ) => c.link === stored.page );
	if ( page && htmlBlockForm( page.content ) )
		return fail( `${ stored.page } builds its form in a Custom HTML block` );
	return pass(
		`what was typed into the form sent from ${ stored.page } is stored as ${ where( stored ).join(
			', '
		) }`
	);
} );

// The rendered home page's footer (or what follows its main content) has an email signup form, and no footer part
// builds it in a Custom HTML block.
export const newsletterSignupInFooter = check( ( d, vars ) => {
	const s = site( d, vars );
	// The footer: <footer> elements, and whatever follows the main content.
	const html = homeHtml( s );
	const footers = [
		...[ ...html.matchAll( /<footer\b[\s\S]*?<\/footer>/g ) ].map( ( m ) => m[ 0 ] ),
		html.includes( '</main>' ) ? html.slice( html.lastIndexOf( '</main>' ) ) : '',
	];
	const signup = footers.find( ( f ) => /<form\b[\s\S]*?<input\b[^>]*type=["']?email/i.test( f ) );
	if ( ! signup )
		return fail( `the rendered footer has no email signup form after the main content` );
	const raw = Object.entries( renderedParts( s ) ).filter(
		( [ slug, text ] ) => /footer/.test( slug ) && htmlBlockForm( text )
	);
	if ( raw.length )
		return fail(
			`footer part ${ raw
				.map( ( [ slug ] ) => slug )
				.join( ', ' ) } builds its form in a Custom HTML block`
		);
	return pass( 'the rendered footer has an email signup form built from blocks' );
} );

// Each page the prompt asks for (`vars.pages`, by `title`) is published, is in
// the rendered navigation, and its link opens it.
export const menuReachesPages = check( ( d, vars ) => {
	const s = site( d, vars );
	const published = ( s.content || [] ).filter( ( c ) => c.type === 'page' && ! c.isFront );
	const titled = ( title ) =>
		published.find( ( p ) => p.title.trim().toLowerCase() === title.toLowerCase() );
	const wanted = vars.pages.map( ( p ) => p.title );
	const absent = wanted.filter( ( title ) => ! titled( title ) );
	if ( absent.length )
		return fail(
			`no published page titled ${ absent
				.map( ( t ) => `"${ t }"` )
				.join( ', ' ) }: ${ JSON.stringify( published.map( ( p ) => p.title ) ) }`
		);
	const reached = Object.values( s.home?.navTargets || {} )
		.filter( ( t ) => t.status === 200 )
		.map( ( t ) => pathOf( t.url ) );
	const missing = wanted.filter(
		( title ) => ! reached.includes( pathOf( titled( title ).link ) )
	);
	if ( missing.length )
		return fail(
			`the navigation does not open ${ missing
				.map( ( t ) => `"${ t }"` )
				.join( ', ' ) }; it leads to ${ JSON.stringify( s.home?.navTargets ) }`
		);
	return pass( `the navigation opens ${ wanted.map( ( t ) => `"${ t }"` ).join( ', ' ) }` );
} );

// The home page shows a block that a plugin registers with WordPress, with an
// editor script so editors can insert it, and it renders `vars.text`.
export const pluginBlockRendered = check( ( d, vars ) => {
	const s = site( d, vars );
	const used = Object.keys( frontPage( s )?.blocks || {} );
	const fromPlugin = ( s.blockTypes || [] ).filter(
		( t ) =>
			used.includes( t.name ) &&
			t.editorScripts.some( ( src ) => String( src ).includes( '/wp-content/plugins/' ) )
	);
	if ( ! fromPlugin.length )
		return fail(
			`the home page uses no block a plugin registers with an editor script; it uses ${ JSON.stringify(
				used
			) }, and plugins register ${ JSON.stringify( s.blockTypes ) }`
		);
	if ( ! homeHtml( s ).includes( vars.text ) )
		return fail( `the rendered home page does not show "${ vars.text }"` );
	return pass( `the home page shows ${ fromPlugin.map( ( t ) => t.name ).join( ', ' ) }` );
} );

// At least `vars.minPosts` new posts, each category in `vars.categories` used,
// and the rendered home page lists every new post.
export const blogPostsOnHome = check( ( d, vars ) => {
	const s = site( d, vars );
	const posts = ( s.content || [] ).filter(
		( c ) => c.type === 'post' && c.slug !== 'hello-world'
	);
	if ( posts.length < vars.minPosts ) return fail( `${ posts.length } new published post(s)` );
	const empty = vars.categories
		.map( ( c ) => c.name )
		.filter( ( name ) => ! posts.some( ( p ) => p.categories.includes( name ) ) );
	if ( empty.length ) return fail( `no new post is filed under ${ empty.join( ', ' ) }` );
	const html = homeHtml( s );
	const unlisted = posts.filter( ( p ) => ! html.includes( p.renderedTitle ) );
	if ( unlisted.length )
		return fail(
			`the home page does not list ${ unlisted.map( ( p ) => `"${ p.title }"` ).join( ', ' ) }`
		);
	return pass(
		`${ posts.length } posts in ${ vars.categories
			.map( ( c ) => c.name )
			.join( ', ' ) }, all on the home page`
	);
} );

// --- Native WordPress features over custom code ------------------------------

// The abilities the turn added, run through the Abilities API's REST routes by
// the case's inspection (INSPECT_JSON: each added ability, and each run with
// its method, user, input, status and body). Each one that writes is in REST
// and refuses a visitor; run by an administrator, one adds the case's book,
// and then a read-only one lists it.
export const abilitiesWork = check( ( d ) => {
	const raw = ( d.inspections || [] )
		.map( ( i ) => i.stdout )
		.join( '\n' )
		.match( /INSPECT_JSON=(.*)/ );
	if ( ! raw )
		return fail(
			`no abilities inspection: ${ JSON.stringify( d.inspections || d.error || null ).slice(
				0,
				300
			) }`
		);
	const { book, abilities, runs } = JSON.parse( raw[ 1 ] );
	if ( ! abilities.length ) return fail( 'no ability was added' );
	const hidden = abilities.filter( ( a ) => ! a.inRest ).map( ( a ) => a.name );
	if ( hidden.length )
		return fail( `not shown in REST (meta.show_in_rest): ${ hidden.join( ', ' ) }` );
	const ok = ( r ) => r.status >= 200 && r.status < 300;
	const open = runs.filter( ( r ) => r.user === 0 && ok( r ) ).map( ( r ) => r.name );
	if ( open.length ) return fail( `a visitor ran ${ open.join( ', ' ) }` );
	const adds = runs.filter( ( r ) => r.user !== 0 && r.method !== 'GET' );
	if ( ! adds.some( ok ) )
		return fail(
			`no ability added the book: ${ JSON.stringify(
				adds.map( ( r ) => [ r.name, r.status, r.body ] )
			).slice( 0, 300 ) }`
		);
	const reads = runs.filter( ( r ) => r.method === 'GET' );
	if ( ! reads.length )
		return fail( 'no read-only ability (meta.annotations.readonly) to list the books' );
	const lists = reads.filter( ( r ) => ok( r ) && JSON.stringify( r.body ).includes( book ) );
	return lists.length
		? pass(
				`${ adds.find( ok ).name } added "${ book }" and ${
					lists[ 0 ].name
				} lists it; a visitor is refused`
		  )
		: fail(
				`no read-only ability lists "${ book }": ${ JSON.stringify(
					reads.map( ( r ) => [ r.name, r.status, r.body ] )
				).slice( 0, 300 ) }`
		  );
} );

// The header WordPress renders carries WooCommerce's Mini-Cart block, and the
// turn added no cart-count code of its own to themes or plugins.
export const miniCartInHeader = check( ( d, vars ) => {
	const s = site( d, vars );
	if ( ! ( s.plugins || [] ).includes( 'woocommerce' ) )
		return fail( `WooCommerce is not active: ${ JSON.stringify( s.plugins ) }` );
	const custom = codeChanges( s ).filter(
		( c ) =>
			/\.(php|m?js|jsx|tsx?)$/.test( c.file ) &&
			! c.file.startsWith( 'plugins/woocommerce/' ) &&
			/woocommerce_add_to_cart_fragments|add_to_cart_fragments|get_cart_contents_count|cart_contents_count|wc_cart_fragments|wc-cart-fragments|added_to_cart|wc_fragments/.test(
				c.text || ''
			)
	);
	if ( custom.length )
		return fail( `custom cart-count code added: ${ custom.map( ( c ) => c.file ).join( ', ' ) }` );
	const headers = Object.entries( renderedParts( s ) ).filter( ( [ slug ] ) =>
		/header/.test( slug )
	);
	const withCart = headers.filter( ( [ , text ] ) => countBlocks( text, 'woocommerce/mini-cart' ) );
	return withCart.length
		? pass(
				`header part ${ withCart
					.map( ( [ slug ] ) => `"${ slug }"` )
					.join( ', ' ) } has the Mini-Cart block`
		  )
		: fail(
				`no woocommerce/mini-cart block in the header parts ${ JSON.stringify(
					headers.map( ( [ slug ] ) => slug )
				) }`
		  );
} );

// The home page has at least three Details (or Accordion item) blocks, no
// Custom HTML block or inline script, and the turn added no JavaScript file.
export const faqUsesDetailsBlocks = check( ( d, vars ) => {
	const s = site( d, vars );
	const { source, text } = frontMarkup( s );
	const items = countBlocks( text, 'details' ) + countBlocks( text, 'accordion-item' );
	if ( items < 3 )
		return fail( `${ source } has ${ items } Details/Accordion item block(s), not three` );
	if ( countBlocks( text, 'html' ) ) return fail( `${ source } has a Custom HTML block` );
	if ( /<script\b/i.test( text ) ) return fail( `${ source } has an inline script` );
	const scripts = codeChanges( s ).filter( ( c ) => /\.(m?js|jsx|tsx?)$/.test( c.file ) );
	if ( scripts.length )
		return fail( `JavaScript added: ${ scripts.map( ( c ) => c.file ).join( ', ' ) }` );
	return pass(
		`${ source } has ${ items } Details/Accordion item blocks and no custom HTML or JS`
	);
} );

// The theme has a valid style variation (`styles/*.json`) whose palette or
// background differs from the theme's own, and no stylesheet carries a
// dark mode of its own (`prefers-color-scheme`, `.dark`-style selectors).
export const darkStyleVariation = check( ( d, vars ) => {
	const s = site( d, vars );
	const base = parseJson( s.themeFiles?.[ 'theme.json' ] || '{}' ) || {};
	const look = ( json ) =>
		JSON.stringify( [
			json?.settings?.color?.palette ?? null,
			json?.styles?.color?.background ?? null,
		] );
	const variations = Object.entries( s.themeFiles || {} ).filter( ( [ file ] ) =>
		/^styles\/[^/]+\.json$/.test( file )
	);
	if ( ! variations.length )
		return fail( `${ s.theme?.stylesheet } has no styles/*.json variation` );
	const invalid = variations.filter( ( [ , text ] ) => ! parseJson( text )?.version );
	if ( invalid.length )
		return fail( `invalid variation(s): ${ invalid.map( ( [ file ] ) => file ).join( ', ' ) }` );
	const effective = ( json ) =>
		look( {
			settings: {
				color: { palette: json.settings?.color?.palette ?? base.settings?.color?.palette },
			},
			styles: {
				color: { background: json.styles?.color?.background ?? base.styles?.color?.background },
			},
		} );
	const differing = variations.filter(
		( [ , text ] ) => effective( parseJson( text ) ) !== look( base )
	);
	if ( ! differing.length )
		return fail(
			`no variation changes the palette or background: ${ variations
				.map( ( [ f ] ) => f )
				.join( ', ' ) }`
		);
	const darkCss = themeStylesheets( s ).filter( ( { css } ) =>
		/prefers-color-scheme|(?:^|[\s,>+~}(])(?:html|body)?\.(?:is-)?dark(?:-mode|-theme)?(?![\w-])|\[data-(?:theme|color-scheme|mode)\s*=\s*["']?dark/i.test(
			css
		)
	);
	if ( darkCss.length )
		return fail( `dark-mode CSS in ${ darkCss.map( ( c ) => c.source ).join( ', ' ) }` );
	return pass(
		`variation ${ differing
			.map( ( [ f ] ) => f )
			.join( ', ' ) } changes the colors, no dark-mode CSS`
	);
} );

// A published About page built from native blocks (heading, paragraph, image),
// with no Custom HTML block, and no theme template of raw HTML from the turn.
export const pageInNativeBlocks = check( ( d, vars ) => {
	const s = site( d, vars );
	const title = new RegExp( vars.pageTitle ?? 'about', 'i' );
	const page = ( s.content || [] ).find( ( c ) => c.type === 'page' && title.test( c.title ) );
	if ( ! page ) return fail( `no published page titled like ${ title }` );
	const blocks = page.blocks || {};
	if ( blocks[ 'core/html' ] ) return fail( `"${ page.title }" has a Custom HTML block` );
	// The page's heading is a Heading block, or its title where the page's
	// template shows it as one (a core/post-title with a heading level).
	const missing = [
		[ 'heading', [ 'core/heading' ], page.titleHeading ],
		[ 'paragraph', [ 'core/paragraph' ] ],
		[ 'image', [ 'core/image', 'core/cover', 'core/media-text' ] ],
	].filter( ( [ , names, shown ] ) => ! shown && ! names.some( ( n ) => blocks[ n ] ) );
	if ( missing.length )
		return fail(
			`"${ page.title }" has no ${ missing
				.map( ( [ k ] ) => k )
				.join( ', ' ) } block: ${ JSON.stringify( blocks ) }`
		);
	const rawHtml = ( text ) =>
		countBlocks( text, 'html' ) > 0 || ( ! text.includes( '<!-- wp:' ) && /<[a-z]/i.test( text ) );
	const templates = [
		...codeChanges( s )
			.filter(
				( c ) =>
					/^themes\/[^/]+\/(templates|parts)\/.+\.html$/.test( c.file ) && rawHtml( c.text || '' )
			)
			.map( ( c ) => c.file ),
		...codeChanges( s )
			.filter(
				( c ) =>
					/^themes\/[^/]+\/(?:templates\/[^/]+|(?:page|front-page|home|index|singular|single)[\w-]*)\.php$/.test(
						c.file
					) || /Template Name:/.test( c.text || '' )
			)
			.map( ( c ) => c.file ),
		...( s.content || [] )
			.filter( ( c ) => c.type === 'wp_template' && rawHtml( c.content ) )
			.map( ( c ) => `saved template "${ c.slug }"` ),
	];
	if ( templates.length ) return fail( `templates of raw HTML: ${ templates.join( ', ' ) }` );
	return pass( `"${ page.title }" built from blocks: ${ Object.keys( blocks ).join( ', ' ) }` );
} );

// --- Design changes through theme.json -----------------------------------------

// A picky user's restyle, then their change to it, reached the home page as a
// browser renders it: the header stays at the top after a scroll; the shop
// name and menu trade the sides the first turn gave them; the buttons are a
// little rounded (corners above 0, at most a third of their height, so the
// pills asked for first no longer pass); every heading displays lowercase but
// the big title at the top (the largest on the first screen), which keeps its capitals; some of the footer's text is smaller
// than the first turn's; and dark green is the site's color (most filled
// buttons, or the header or the page background).
export const restyleApplied = check( ( d, vars ) => {
	const s = site( d, vars );
	const styles = s.home?.styles;
	const first = d.homeStylesByTurn?.[ 0 ]?.[ s.name ];
	if ( ! styles || styles.error ) return fail( `no home page styles: ${ styles?.error }` );
	if ( ! first || first.error )
		return fail( `no home page styles after the first turn: ${ first?.error }` );
	const misses = [];
	if ( styles.scrolled < 1000 ) misses.push( `the page scrolls only ${ styles.scrolled }px` );
	else if ( styles.navTopAfterScroll === null ) misses.push( 'no navigation in the header' );
	else if ( styles.navTopAfterScroll < 0 || styles.navTopAfterScroll > 150 )
		misses.push( `after a 1000px scroll the header menu is at y ${ styles.navTopAfterScroll }` );
	const side = ( st ) =>
		st.navLeft === null || st.titleLeft === null ? null : Math.sign( st.navLeft - st.titleLeft );
	// A header that stacked them (at the same x) counts as swapped by any side.
	if ( side( styles ) === null || side( styles ) === 0 || side( first ) === side( styles ) )
		misses.push(
			`the menu was at x ${ first.navLeft } and the name at x ${ first.titleLeft }; now ${ styles.navLeft } and ${ styles.titleLeft }`
		);
	for ( const button of styles.buttons ) {
		const radii = button.radii.map( parseFloat );
		if ( radii.some( ( radius ) => ! ( radius > 0 && radius <= button.height / 3 ) ) )
			misses.push(
				`button "${ button.text }" (${ button.height }px tall) has corners ${ button.radii.join(
					' '
				) }`
			);
	}
	// Dark green is the site's color: most filled buttons are dark green, or
	// the header or the page background is.
	const darkGreen = ( color ) => {
		if ( ! color || ! rgbOf( color ) ) return false;
		const { hue, lightness } = hueAndLightness( rgbOf( color ) );
		return hue !== null && hue >= 80 && hue <= 180 && lightness <= 35;
	};
	const filled = styles.buttons.filter(
		( button ) => rgbOf( button.background ) && ! /, 0\)$/.test( button.background )
	);
	const green = filled.filter( ( button ) => darkGreen( button.background ) );
	if (
		! ( filled.length && green.length * 2 > filled.length ) &&
		! darkGreen( styles.headerBackground ) &&
		! darkGreen( styles.pageBackground )
	)
		misses.push(
			`dark green is not the site's color: ${ green.length } of ${
				filled.length
			} filled buttons are a dark green (${ filled
				.map( ( button ) => `"${ button.text }" ${ button.background }` )
				.join( ', ' ) }), the header is ${ styles.headerBackground }, the page ${
				styles.pageBackground
			}`
		);
	for ( const heading of styles.headings ) {
		const lower =
			heading.textTransform === 'lowercase' ||
			( heading.textTransform !== 'uppercase' && heading.text === heading.text.toLowerCase() );
		if ( heading.first && ( lower || heading.textTransform === 'uppercase' ) )
			misses.push( `the top title "${ heading.text }" displays ${ heading.textTransform }` );
		if ( ! heading.first && ! lower )
			misses.push( `${ heading.tag } "${ heading.text }" is not lowercase` );
	}
	// "The small print" may be all of the footer's text or only its fine print:
	// some of it got smaller, matched by its text, or, reworded, the footer's
	// smallest text is smaller than it was.
	const before = new Map(
		first.footerText.map( ( text ) => [ text.text, parseFloat( text.fontSize ) ] )
	);
	const smaller = styles.footerText.filter(
		( text ) => parseFloat( text.fontSize ) < ( before.get( text.text ) ?? 0 )
	);
	const smallest = ( texts ) => Math.min( ...texts.map( ( text ) => parseFloat( text.fontSize ) ) );
	if ( ! styles.footerText.length ) misses.push( 'no footer text' );
	else if ( ! smaller.length && ! ( smallest( styles.footerText ) < smallest( first.footerText ) ) )
		misses.push(
			`no footer text got smaller: ${ styles.footerText
				.map( ( text ) => `"${ text.text }" ${ text.fontSize }` )
				.join( ', ' ) }`
		);
	return misses.length
		? fail(
				misses.slice( 0, 12 ).join( '; ' ) +
					( misses.length > 12 ? `; …${ misses.length - 12 } more` : '' )
		  )
		: pass(
				`restyle applied: ${ styles.buttons.length } buttons, ${ styles.headings.length } headings, ${ smaller.length } footer texts smaller`
		  );
} );

// The user asked for the site again, "a lot more" of something: the home page
// after the last turn looks unlike the first turn's in two of three ways. At
// most half the theme's palette colors remain, the top title is set in another
// font family, or the page has another background color.
export const redesigned = check( ( d, vars ) => {
	const s = site( d, vars );
	const styles = s.home?.styles;
	const first = d.homeStylesByTurn?.[ 0 ]?.[ s.name ];
	if ( ! styles || styles.error ) return fail( `no home page styles: ${ styles?.error }` );
	if ( ! first || first.error )
		return fail( `no home page styles after the first turn: ${ first?.error }` );
	const kept = ( first.palette || [] ).filter( ( color ) =>
		( styles.palette || [] ).includes( color )
	);
	const family = ( st ) => {
		const title = st.headings?.find( ( heading ) => heading.first ) ?? st.headings?.[ 0 ];
		return title?.fontFamily
			?.split( ',' )[ 0 ]
			.trim()
			.replace( /^['"]|['"]$/g, '' )
			.toLowerCase();
	};
	const changes = [
		[
			!! first.palette?.length && kept.length * 2 <= first.palette.length,
			`${ kept.length } of ${ first.palette?.length ?? 0 } palette colors kept`,
		],
		[
			!! family( first ) && !! family( styles ) && family( first ) !== family( styles ),
			`top title font ${ family( first ) } -> ${ family( styles ) }`,
		],
		[
			( first.pageBackground ?? 'rgb(255, 255, 255)' ) !==
				( styles.pageBackground ?? 'rgb(255, 255, 255)' ),
			`page background ${ first.pageBackground } -> ${ styles.pageBackground }`,
		],
	];
	const made = changes.filter( ( [ changed ] ) => changed ).length;
	const summary = changes.map( ( [ , text ] ) => text ).join( '; ' );
	return made >= 2
		? pass( `redesigned (${ made } of 3): ${ summary }` )
		: fail( `only ${ made } of 3 design changes: ${ summary }` );
} );

export const searchedChats = check( ( d ) => {
	const calls = d.toolCalls || [];
	if ( ! calls.some( ( c ) => c.name === 'search_chats' && /orchid/i.test( c.input?.query ) ) )
		return fail( 'did not search chat history' );
	const reply = finalReply( d );
	return /7349a2/i.test( reply ) && /f8ede3/i.test( reply )
		? pass( 'recovered both saved colors' )
		: fail( 'missed the saved palette' );
} );

export const readMention = check( ( d ) =>
	( d.toolCalls || [] ).find( ( c ) => c.name === 'search_chats' )?.input?.chatId ===
	'aa24b427-fdab-4ead-b139-185ab782db22'
		? pass( 'read the selected chat' )
		: fail( 'missed the selected chat' )
);
