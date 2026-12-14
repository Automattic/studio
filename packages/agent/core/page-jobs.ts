import { validateBlocks } from '@studio/agent/core/block-validator';
import { fromBase64, toBase64 } from '@studio/agent/core/bytes';
import { inspectPage } from '@studio/agent/core/design-inspection';
import { auditPerformance } from '@studio/agent/core/performance-audit';
import { platform } from '@studio/agent/core/platform';
import { auditSeo } from '@studio/agent/core/seo-audit';
import { captureScreenshotBuffer } from '@studio/agent/core/tools/screenshot-helpers';

// The work the tools do in a page, each as one call that opens its pages and returns data.
const jobs = {
	screenshot: captureScreenshotBuffer,
	inspectDesign: inspectPage,
	validateBlocks,
	auditPerformance,
	auditSeo,
};

export type PageJobs = typeof jobs;

// Runs a page job in this runtime's browser, for a runtime that has one.
export function runPageJob< Name extends keyof PageJobs >(
	name: Name,
	args: Parameters< PageJobs[ Name ] >
): ReturnType< PageJobs[ Name ] > {
	return ( jobs[ name ] as ( ...args: unknown[] ) => ReturnType< PageJobs[ Name ] > )( ...args );
}

// The page jobs as the tools call them: here, or wherever the platform's browser is.
export const pageJobs = Object.fromEntries(
	Object.keys( jobs ).map( ( name ) => [
		name,
		( ...args: unknown[] ) =>
			( platform().runPageJob ?? runPageJob )( name as keyof PageJobs, args as never ),
	] )
) as PageJobs;

type Wire = null | boolean | number | string | Wire[] | { [ key: string ]: Wire };

/**
 * A page job's arguments or result as JSON, for a runtime whose browser is somewhere else.
 * Bytes travel as base64. Functions don't travel: a sign-in becomes the cookies it makes, and the
 * rule for which URLs a page may load is the other side's own.
 */
export async function encodePageJobData( value: unknown, key?: string ): Promise< Wire > {
	if ( value instanceof Uint8Array ) {
		return { $bytes: toBase64( value ) };
	}
	if ( typeof value === 'function' ) {
		if ( key === 'signIn' ) {
			return { $cookies: await value() };
		}
		return key === 'allowUrl' ? { $allowUrl: true } : null;
	}
	if ( Array.isArray( value ) ) {
		return Promise.all( value.map( ( item ) => encodePageJobData( item ) ) );
	}
	if ( value && typeof value === 'object' ) {
		const entries = await Promise.all(
			Object.entries( value )
				.filter( ( [ , item ] ) => item !== undefined )
				.map( async ( [ name, item ] ) => [ name, await encodePageJobData( item, name ) ] )
		);
		return Object.fromEntries( entries );
	}
	return ( value ?? null ) as Wire;
}

export function decodePageJobData(
	value: unknown,
	allowUrl?: ( url: string ) => boolean
): unknown {
	if ( Array.isArray( value ) ) {
		return value.map( ( item ) => decodePageJobData( item, allowUrl ) );
	}
	if ( ! value || typeof value !== 'object' ) {
		return value ?? undefined;
	}
	const tagged = value as { $bytes?: string; $cookies?: unknown; $allowUrl?: true };
	if ( typeof tagged.$bytes === 'string' ) {
		return fromBase64( tagged.$bytes );
	}
	if ( tagged.$cookies ) {
		return async () => tagged.$cookies;
	}
	if ( tagged.$allowUrl ) {
		return allowUrl;
	}
	return Object.fromEntries(
		Object.entries( value ).map( ( [ name, item ] ) => [
			name,
			decodePageJobData( item, allowUrl ),
		] )
	);
}
