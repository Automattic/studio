import { z } from 'zod';
import { runReprintCommandUntilComplete } from 'cli/lib/pull/reprint-client';

const sourceSiteSchema = z.object( {
	tablePrefix: z.string().nullable(),
	contentDirectory: z.string().nullable(),
	// The remote's ABSPATH, where `pull-files` writes core.
	wordpressAbsolutePath: z.string().nullable().default( null ),
	// Reprint releases before WordPress/reprint#982 don't report it.
	wordpressVersion: z.string().nullable().default( null ),
} );

const reprintMetadataSchema = z.object( {
	hasLocalIndex: z.boolean(),
	pullStage: z.unknown(),
	sourceSite: sourceSiteSchema,
} );

export type ReprintMetadata = z.infer< typeof reprintMetadataSchema >;

export const emptyReprintMetadata: ReprintMetadata = {
	hasLocalIndex: false,
	pullStage: null,
	sourceSite: {
		tablePrefix: null,
		contentDirectory: null,
		wordpressAbsolutePath: null,
		wordpressVersion: null,
	},
};

export async function getReprintMetadata( options: {
	apiUrl: string;
	stateDirectory: string;
	verbose: boolean;
} ): Promise< ReprintMetadata > {
	const result = await runReprintCommandUntilComplete(
		[ 'pull-metadata', options.apiUrl, `--state-dir=${ options.stateDirectory }` ],
		undefined,
		{ verboseCommands: options.verbose }
	);

	try {
		return reprintMetadataSchema.parse( JSON.parse( result.stdout.trim() ) );
	} catch ( error ) {
		throw new Error( `Invalid metadata returned by reprint: ${ String( error ) }` );
	}
}
