import { validateBlocks } from '@studio/agent/core/block-validator';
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
