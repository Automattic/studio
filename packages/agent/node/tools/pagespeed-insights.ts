import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { parseWebUrl } from '@studio/agent/core/page-urls';
import { platform } from '@studio/agent/core/platform';
import { defineTool, REMOTE_READ } from '@studio/agent/core/tools/define-tool';
import { ToolError } from '@studio/agent/core/tools/tool-error';
import { textResult } from '@studio/agent/core/tools/utils';
import type { AskUserHandler } from '@studio/agent/core/types';

interface LighthouseAudit {
	title?: string;
	displayValue?: string;
	numericValue?: number;
	score?: number | null;
	details?: { items?: { url?: string }[] };
}

interface PageSpeedReport {
	lighthouseResult?: {
		runtimeError?: { code: string };
		fetchTime?: string;
		categories?: { performance?: { score?: number } };
		audits?: Record< string, LighthouseAudit >;
	};
}

async function measure( url: string, strategy: 'mobile' | 'desktop', signal?: AbortSignal ) {
	const endpoint = new URL( 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed' );
	endpoint.searchParams.set( 'url', url );
	endpoint.searchParams.set( 'strategy', strategy );
	const timeout = AbortSignal.timeout( 90000 );
	const key = process.env.STUDIO_PAGESPEED_API_KEY;
	try {
		const response = await fetch( endpoint, {
			headers: key ? { 'X-Goog-Api-Key': key } : undefined,
			signal: signal ? AbortSignal.any( [ signal, timeout ] ) : timeout,
			redirect: 'error',
		} );
		if ( response.status === 429 ) {
			return {
				error:
					'PageSpeed quota exceeded (HTTP 429). Keep the built-in results. Do not retry or ask for credentials in chat.',
			};
		}
		if ( ! response.ok ) {
			return { error: 'PageSpeed HTTP ' + response.status };
		}
		const { lighthouseResult: report } = ( await response.json() ) as PageSpeedReport;
		const score = report?.categories?.performance?.score;
		if ( ! report?.audits || report.runtimeError || typeof score !== 'number' ) {
			return { error: report?.runtimeError?.code ?? 'No Lighthouse report' };
		}
		const audits = report.audits;
		const opportunities = Object.entries( audits )
			.filter(
				( [ id, audit ] ) =>
					typeof audit.score === 'number' &&
					audit.score < 0.9 &&
					( audit.details || id.endsWith( '-insight' ) )
			)
			.sort( ( [ , a ], [ , b ] ) => Number( a.score ) - Number( b.score ) )
			.slice( 0, 8 )
			.map( ( [ id, audit ] ) => ( {
				id,
				title: audit.title,
				value: audit.displayValue,
				resources: audit.details?.items
					?.flatMap( ( item ) =>
						typeof item?.url === 'string' && item.url.startsWith( 'http' )
							? [ item.url.split( /[?#]/ )[ 0 ] ]
							: []
					)
					.slice( 0, 5 ),
			} ) );
		return {
			timestamp: report.fetchTime,
			score: Math.round( score * 100 ),
			lcpMs: audits[ 'largest-contentful-paint' ]?.numericValue,
			cls: audits[ 'cumulative-layout-shift' ]?.numericValue,
			fcpMs: audits[ 'first-contentful-paint' ]?.numericValue,
			totalBlockingMs: audits[ 'total-blocking-time' ]?.numericValue,
			opportunities,
		};
	} catch {
		signal?.throwIfAborted();
		return { error: timeout.aborted ? 'PageSpeed timed out' : 'Could not read PageSpeed results' };
	}
}

export function createPageSpeedTool( ask: AskUserHandler ) {
	return defineTool(
		'pagespeed_insights',
		'Optional Google PageSpeed Insights lab reports for one public page, mobile and desktop. Call only for a requested PageSpeed check. This tool asks for one-time approval itself. Never use another tool to submit the URL.',
		{
			url: Type.String( {
				description: 'Public page URL without credentials, query parameters or fragments.',
			} ),
		},
		async ( args, { signal, onProgress } ) => {
			signal?.throwIfAborted();
			const url = parseWebUrl( args.url );
			const host = url.hostname.replace( /\.$/, '' );
			if (
				! host.includes( '.' ) ||
				isIP( host ) ||
				/\.(?:localhost|local|test|internal|invalid|lan|home|arpa)$/i.test( host ) ||
				url.port ||
				/[?#]/.test( url.href ) ||
				/\/(?:wp-admin|wp-login\.php)(?:\/|$)/i.test( decodeURIComponent( url.pathname ) )
			) {
				throw new ToolError(
					'PageSpeed needs a public page URL without credentials, a custom port, query string or fragment.'
				);
			}
			const question = __( 'Send this URL to Google PageSpeed Insights?' );
			const approve = __( 'Allow once' );
			const answers = await ask( [
				{
					question,
					options: [
						{ label: approve, description: '' },
						{ label: __( 'Decline' ), description: '' },
					],
					confirmation: {
						details: [
							url.href,
							__( 'Google will visit this page for one mobile and one desktop performance test.' ),
						],
					},
				},
			] );
			if ( answers[ question ] !== approve ) {
				return textResult(
					'Declined. No URL was sent. Do not retry or send it another way. Continue with the built-in audit.'
				);
			}
			signal?.throwIfAborted();
			const addresses = await lookup( host, { all: true } ).catch( () => [] );
			if (
				! addresses.length ||
				addresses.some( ( { address } ) => platform().network.isLocal( address ) )
			) {
				throw new ToolError(
					'PageSpeed requires a publicly resolvable site. No URL was sent to Google.'
				);
			}
			signal?.throwIfAborted();
			onProgress( 'Running Google PageSpeed Insights…' );
			const [ mobile, desktop ] = await Promise.all( [
				measure( url.href, 'mobile', signal ),
				measure( url.href, 'desktop', signal ),
			] );
			return textResult( JSON.stringify( { url: url.href, mobile, desktop } ) );
		},
		{
			title: () => __( 'Run Google PageSpeed Insights' ),
			annotations: REMOTE_READ,
			promptSnippet:
				'When requested, check a public page with Google PageSpeed Insights after one-time approval.',
		}
	);
}
